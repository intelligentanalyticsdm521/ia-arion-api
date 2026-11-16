// routes/arion/mailboxes.js - business mailboxes on the business's own domain
// (PLAN_IDA_WORK_2026-11-10 item 7.7). Backend only: the Mailboxes page waits
// for Brandon's approval of its mockup (knowledge-base walks/).
//
//   GET    /arion/mailboxes?domain=                the allowance, the limits shown,
//                                                  each mailbox, the DNS the domain needs
//   POST   /arion/mailboxes                         { domain, localPart, displayName }
//   POST   /arion/mailboxes/:id/retry               after IA did the hPanel step
//   POST   /arion/mailboxes/:id/password            a new password, answered once
//   DELETE /arion/mailboxes/:id
//   POST   /arion/mailboxes/dns                     { switchMail } add the email records where
//                                                  IDA holds the DNS (MAILBOX_WRITES gate)
// IDA STAFF (createMailboxesAdminRouter, middleware/requireFounder.js, mounted at /admin):
//   GET    /admin/mailboxes/waiting                 every business's mailbox waiting for a
//                                                  Hostinger step, and what IA does in hPanel
//   POST   /admin/mailboxes/:id/retry               Try again (the password is never shown to staff)
//
// Screens: Digital Presence (ARION) > Hosting > Mailboxes and IDA staff console >
// Platform > Mailboxes waiting (walks/MOCKUP_BUSINESS_MAILBOXES_2026-11-10, built
// 16 Nov 2026 on its Recommended answers).
//
// Mounted in routes/arion.js under /mailboxes, behind requireArionAccess. Writes
// need a business admin (requireArionTenantAdmin). Everything goes through
// lib/mailboxes (the provider interface, the stand-in on dev, the catalog
// allowance); nothing here buys anything, and DNS is written only by
// applyMailboxDns behind the MAILBOX_WRITES gate.

import { Router } from 'express';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { getEmailFromClaims } from '../../lib/claims.js';
import { requireFounder } from '../../middleware/requireFounder.js';
import * as P from '../../lib/mailboxes/provision.js';

/** Test seam: production builds these per request. */
export const mailboxDeps = {
  async build(env = process.env) {
    const { mailboxProvider } = await import('../../lib/mailboxes/provider.js');
    const { defaultMailboxStore, makeOwnDomainReader, makeBusinessNames } = await import('../../lib/mailboxes/store.js');
    const { getEntitlements } = await import('../../lib/entitlements.js');
    const { hostingerStubActive } = await import('../../lib/hostingerStub.js');
    const { default: sql } = await import('mssql');
    const { getServicesPool } = await import('../../db/servicesPool.js');
    const { getPlatformPool } = await import('../../db/platformPool.js');
    const provider = await mailboxProvider(env);
    const stub = hostingerStubActive(env);
    const readZone = stub
      ? async () => []
      : async (domain) => (await import('../../lib/hostinger.js')).getDnsRecords(domain);
    // Only ever called once applyMailboxDns has passed the MAILBOX_WRITES gate; the stand-in writes nothing.
    const writeZone = stub
      ? async () => ({ ok: true, stubbed: true })
      : async (domain, records, overwrite) => (await import('../../lib/hostinger.js')).createDnsRecords(domain, records, overwrite);
    return {
      provider, store: await defaultMailboxStore(), getEntitlements, readZone, writeZone, env,
      ownDomain: makeOwnDomainReader(getServicesPool, sql),
      businessNames: makeBusinessNames(getPlatformPool, sql),
    };
  },
};

const STATUS_FOR = Object.freeze({
  bad_domain: 400, bad_name: 400, other_domain: 409, taken: 409, not_found: 404, not_active: 409,
  plan_unknown: 503, needs_own_domain: 402, needs_extra_mailbox: 402, provider_failed: 502, dry_run: 409,
  no_domain: 409, not_ida_dns: 409, needs_ok: 409,
});

function send(res, out, okStatus = 200) {
  if (out.ok) return res.status(okStatus).json({ data: out });
  return res.status(STATUS_FOR[out.code] || 400).json({ error: out.code, message: out.message, ...(out.dryRun ? { dryRun: true, wouldCall: out.wouldCall } : {}) });
}

const router = Router();
router.use(requireArionTenantAdmin);

const tenantOf = (req) => req.tenant?.tenantId || null;
const actorOf = (req) => getEmailFromClaims(req.auth || {}) || null;

router.get('/', async (req, res) => {
  try {
    const deps = await mailboxDeps.build();
    const out = await P.listBusinessMailboxes({ tenantId: tenantOf(req), domain: req.query.domain || null }, deps);
    return res.json({ data: out });
  } catch (err) {
    console.error('[mailboxes] list failed:', err.message);
    return res.status(500).json({ error: 'mailboxes_unavailable', message: 'Your mailboxes could not be read just now. Try again in a minute.' });
  }
});

router.post('/', async (req, res) => {
  try {
    const deps = await mailboxDeps.build();
    const b = req.body || {};
    const out = await P.requestMailbox({ tenantId: tenantOf(req), domain: b.domain, localPart: b.localPart, displayName: b.displayName || null, actor: actorOf(req) }, deps);
    return send(res, out, 201);
  } catch (err) {
    console.error('[mailboxes] request failed:', err.message);
    return res.status(500).json({ error: 'mailbox_failed', message: 'The mailbox could not be made just now. Nothing was charged. Try again in a minute.' });
  }
});

for (const [path, fn] of [['/:id/retry', P.retryMailbox], ['/:id/password', P.resetPassword]]) {
  router.post(path, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'bad_id' });
      return send(res, await fn({ tenantId: tenantOf(req), id }, await mailboxDeps.build()));
    } catch (err) {
      console.error(`[mailboxes] ${path} failed:`, err.message);
      return res.status(500).json({ error: 'mailbox_failed', message: 'That did not work just now. Try again in a minute.' });
    }
  });
}

// Email records (screen 3): IDA adds them where it holds the DNS; { switchMail: true } is the
// owner's OK to move mail that goes somewhere else today. Before '/:id' routes on purpose.
router.post('/dns', async (req, res) => {
  try {
    const out = await P.applyMailboxDns({ tenantId: tenantOf(req), switchMail: req.body?.switchMail === true }, await mailboxDeps.build());
    return send(res, out);
  } catch (err) {
    console.error('[mailboxes] dns failed:', err.message);
    return res.status(500).json({ error: 'mailbox_failed', message: 'The email records could not be changed just now. Try again in a minute.' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'bad_id' });
    return send(res, await P.removeMailbox({ tenantId: tenantOf(req), id, actor: actorOf(req) }, await mailboxDeps.build()));
  } catch (err) {
    console.error('[mailboxes] remove failed:', err.message);
    return res.status(500).json({ error: 'mailbox_failed', message: 'The mailbox could not be removed just now. Try again in a minute.' });
  }
});

export default router;

/** IDA staff: Platform > Mailboxes waiting (screen 4). Founder role or the founder token. */
export function createMailboxesAdminRouter() {
  const admin = Router();
  admin.use('/mailboxes', requireFounder);
  admin.get('/mailboxes/waiting', async (req, res) => {
    try {
      return res.json({ data: { mailboxes: await P.listWaitingMailboxes(await mailboxDeps.build()) } });
    } catch (err) {
      console.error('[admin/mailboxes] waiting failed:', err.message);
      return res.status(500).json({ error: 'mailboxes_unavailable', message: 'The list could not be read just now. Try again in a minute.' });
    }
  });
  admin.post('/mailboxes/:id/retry', async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'bad_id' });
      return send(res, await P.staffRetryMailbox({ id }, await mailboxDeps.build()));
    } catch (err) {
      console.error('[admin/mailboxes] retry failed:', err.message);
      return res.status(500).json({ error: 'mailbox_failed', message: 'That did not work just now. Try again in a minute.' });
    }
  });
  return admin;
}

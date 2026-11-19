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

/** Test seam: the cold sender side of staff's list (lib/coldSender.js, lib/coldSenderCarryOn.js). */
export const coldDeps = {
  async build(base = {}) {
    const { defaultColdSenderDeps, stepsOf } = await import('../../lib/coldSender.js');
    const cold = await defaultColdSenderDeps();
    return {
      coldStore: cold.store,
      businessNames: base.businessNames,
      coldSteps: (row, now) => stepsOf(row, [], null, now),
    };
  },
  /** Staff's "Done, check now" for one cold domain row id. null = no such row. */
  async check(id) {
    const { carryOnDeps, runOne, withCarryOnLock } = await import('../../lib/coldSenderCarryOn.js');
    const { makeColdSenderTickets } = await import('../../lib/coldSenderTickets.js');
    const { stepsOf } = await import('../../lib/coldSender.js');
    const { default: sql } = await import('mssql');
    const { getServicesPool } = await import('../../db/servicesPool.js');
    const deps = await carryOnDeps();
    const row = ((await deps.store.listWaitingDomains()) || []).find((r) => r.cold_sender_domain_id === id);
    if (!row) return null;
    return coldCheck(row, {
      deps, stepsOf,
      lock: async (fn) => withCarryOnLock(await getServicesPool(), sql, fn),
      runOne: (o) => runOne({ ...o, tickets: makeColdSenderTickets() }),
    });
  },
};

/**
 * One staff check of a cold row and what it answered, in staff's words. PURE
 * but for its seams ({ deps, lock, runOne, stepsOf }).
 */
export async function coldCheck(row, { deps, lock, runOne, stepsOf, now = Date.now }) {
  const got = await lock(() => runOne({ tenantId: String(row.tenant_id), deps, staff: true, now }));
  if (got.locked) return { http: 409, ok: false, message: 'A check is running now. Try again in a minute.' };
  const out = got.value;
  const after = await deps.store.findDomain(String(row.tenant_id));
  const boxes = after ? ((await deps.store.listMailboxes(after.cold_sender_domain_id)) || []) : [];
  const s = after ? stepsOf(after, boxes, null, now()) : null;
  let message;
  if (!out.ok) message = out.message || 'Nothing to check.';
  else if (after?.status === 'active') message = `Done: ${boxes.length} mailbox${boxes.length === 1 ? '' : 'es'} made. The domain is ready to send.`;
  else if (s?.current === 3) message = 'No email on the domain yet.';
  else if (s?.current === 4 && s.names_pending) message = 'Email is on. The mailboxes are made as soon as the owner confirms their names.';
  else if (s?.current === 4) message = `Email is on. ${s.steps[3].made} of ${s.steps[3].planned} mailboxes made${after?.last_error ? `: ${after.last_error}` : '.'}`;
  else message = 'Checked.';
  return { ok: !!out.ok, status: after?.status || null, step: s?.current || null, checked_at: new Date(now()).toISOString(), message };
}

/** IDA staff: Platform > Mailboxes waiting (screen 4). Founder role or the founder token. */
export function createMailboxesAdminRouter() {
  const admin = Router();
  admin.use('/mailboxes', requireFounder);
  admin.get('/mailboxes/waiting', async (req, res) => {
    try {
      const deps = await mailboxDeps.build();
      const mailboxes = await P.listWaitingMailboxes(deps);
      // 17 Nov 2026: cold sending domains waiting on a person, in the same list. A
      // failure here never hides the business mailboxes.
      let cold = [];
      try { cold = await P.listWaitingColdSenders(await coldDeps.build(deps)); } catch (err) { console.error('[admin/mailboxes] cold senders failed:', err.message); }
      return res.json({ data: { mailboxes: [...cold, ...mailboxes] } });
    } catch (err) {
      console.error('[admin/mailboxes] waiting failed:', err.message);
      return res.status(500).json({ error: 'mailboxes_unavailable', message: 'The list could not be read just now. Try again in a minute.' });
    }
  });
  // "Done, check now" on a cold sender row: the carry-on for that ONE business
  // (lib/coldSenderCarryOn.js runOne: never buys, only that row), staff are not rate limited.
  admin.post('/mailboxes/cold/:id/check', async (req, res) => {
    try {
      const id = Number(String(req.params.id).replace(/^cold-/, ''));
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'bad_id' });
      const out = await coldDeps.check(id);
      if (!out) return res.status(404).json({ error: 'not_found', message: 'That sending domain was not found.' });
      return res.status(out.http || 200).json({ data: out });
    } catch (err) {
      console.error('[admin/mailboxes] cold check failed:', err.message);
      return res.status(500).json({ error: 'mailbox_failed', message: 'That did not work just now. Try again in a minute.' });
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

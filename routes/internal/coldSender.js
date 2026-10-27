// routes/internal/coldSender.js — the cold-email sending domain and mailboxes
// for a Lead Gen business (lib/coldSender.js; scope
// SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27).
//
//   POST /internal/cold-sender/provision
//        { tenantId, plan, businessDomain, businessName?, senderFirstName?,
//          senderLastName?, forwardTo?, dmarcReportTo?, hostingOrderId?, confirm? }
//        Dry run unless confirm === true (JSON boolean): answers the pick and the
//        price and buys nothing.
//   GET  /internal/cold-sender/:tenantId   the business's sending domain and
//        mailboxes (never a password)
//
// The door LUMEN and platform-api call: x-internal-token = PLATFORM_INTERNAL_TOKEN,
// fail closed (the same guard as /internal/flow-actions).
import express from 'express';
import { flowActionGuard } from './flowActions.js';
import { provisionColdSender, defaultColdSenderDeps } from '../../lib/coldSender.js';

export function createColdSenderRouter({ env = process.env, getDeps = defaultColdSenderDeps } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '32kb' }));
  router.use(flowActionGuard(env));

  router.post('/provision', async (req, res) => {
    try {
      const b = req.body || {};
      const deps = await getDeps();
      const out = await provisionColdSender({
        tenantId: b.tenantId, plan: b.plan, businessDomain: b.businessDomain, businessName: b.businessName,
        senderFirstName: b.senderFirstName, senderLastName: b.senderLastName, forwardTo: b.forwardTo,
        dmarcReportTo: b.dmarcReportTo, hostingOrderId: b.hostingOrderId ? Number(b.hostingOrderId) : undefined,
        whoisProfileId: b.whoisProfileId ? Number(b.whoisProfileId) : undefined,
        confirm: b.confirm === true,
      }, deps);
      const status = out.ok ? 200 : (['bad_plan', 'bad_tenant', 'no_candidates'].includes(out.error) ? 400 : 409);
      return res.status(status).json(out);
    } catch (err) {
      console.error('[cold-sender] provision failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.get('/:tenantId', async (req, res) => {
    try {
      if (!/^[0-9a-f-]{36}$/i.test(req.params.tenantId)) return res.status(400).json({ ok: false, error: 'bad_tenant' });
      const { store } = await getDeps();
      const domain = await store.findDomain(req.params.tenantId);
      if (!domain) return res.json({ ok: true, domain: null, mailboxes: [] });
      const mailboxes = await store.listMailboxes(domain.cold_sender_domain_id);
      return res.json({
        ok: true,
        domain: { domain: domain.domain, status: domain.status, plan: domain.plan_key, first_year_cents: domain.first_year_cents, renewal_cents: domain.renewal_cents, purchased_at: domain.purchased_at, last_error: domain.last_error },
        mailboxes,
      });
    } catch (err) {
      console.error('[cold-sender] read failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  return router;
}

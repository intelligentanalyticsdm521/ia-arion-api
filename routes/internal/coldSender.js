// routes/internal/coldSender.js — the cold-email sending domain and mailboxes
// for a Lead Gen business (lib/coldSender.js; scope
// SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27).
//
//   POST /internal/cold-sender/provision
//        { tenantId, plan, businessDomain, ownerName?, replyTo?, forwardTo?,
//          expectDomain?, chosenDomain?, dmarcReportTo?, confirm? }
//        A dry run (the proposal: the pick and its price) unless confirm === true
//        (JSON boolean). With confirm, only `expectDomain` (the one the owner OK'd)
//        or `chosenDomain` (the owner's own pick, the $5/mo add-on; LUMEN checks
//        the add-on) is bought.
//   POST /internal/cold-sender/search { tenantId, query }
//        "Pick your own sending domain": the names under the cap, nothing bought
//   POST /internal/cold-sender/reply-watch { tenantId, destination, confirm? }
//        (28 Oct 2026) a second forwarder (keep copy) on each existing mailbox to
//        the business's reply watch address (coldreply+<token>@...), so a lead's
//        reply stops their Lead Journey. A dry run unless confirm === true.
//        provision also takes replyWatchTo for the mailboxes it makes.
//   GET  /internal/cold-sender/:tenantId   the business's sending domain and
//        mailboxes (never a password), each with today's cap, sends and what is
//        left (the ramp), and send_capacity = the sends left today across them
//        (LUMEN's journey per-run limit)
//
// The door LUMEN calls: x-internal-token = PLATFORM_INTERNAL_TOKEN, fail closed
// (the same guard as /internal/flow-actions).
import express from 'express';
import { flowActionGuard } from './flowActions.js';
import { provisionColdSender, searchColdDomain, addReplyWatch, defaultColdSenderDeps, mailboxToday, sendCapacity, FREE_MAILBOXES, CAP_CENTS } from '../../lib/coldSender.js';

const TENANT_RE = /^[0-9a-f-]{36}$/i;

export function createColdSenderRouter({ env = process.env, getDeps = defaultColdSenderDeps } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '32kb' }));
  router.use(flowActionGuard(env));

  router.post('/provision', async (req, res) => {
    try {
      const b = req.body || {};
      const deps = await getDeps();
      const out = await provisionColdSender({
        tenantId: b.tenantId, plan: b.plan, businessDomain: b.businessDomain, ownerName: b.ownerName,
        replyTo: b.replyTo, forwardTo: b.forwardTo, expectDomain: b.expectDomain, chosenDomain: b.chosenDomain, mailboxNames: Array.isArray(b.mailboxNames) ? b.mailboxNames : undefined,
        dmarcReportTo: b.dmarcReportTo, postalAddress: b.postalAddress, replyWatchTo: b.replyWatchTo, whoisProfileId: b.whoisProfileId ? Number(b.whoisProfileId) : undefined,
        confirm: b.confirm === true,
      }, deps);
      const status = out.ok ? 200 : (['bad_plan', 'bad_tenant', 'no_candidates', 'ending_not_allowed'].includes(out.error) ? 400 : 409);
      // Every refusal is written down, so a failed OK, set up is never silent (2 Nov 2026).
      if (!out.ok && b.confirm === true) console.warn('[cold-sender] provision refused:', out.error, '-', out.message, '| tenant', b.tenantId);
      return res.status(status).json(out);
    } catch (err) {
      console.error('[cold-sender] provision failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.post('/search', async (req, res) => {
    try {
      const b = req.body || {};
      if (!TENANT_RE.test(String(b.tenantId || ''))) return res.status(400).json({ ok: false, error: 'bad_tenant' });
      const deps = await getDeps();
      const out = await searchColdDomain({ query: b.query, businessDomain: b.businessDomain }, deps);
      if (!out.ok) return res.status(out.error === 'no_candidates' ? 400 : 409).json(out);
      return res.json({
        ok: true,
        results: out.considered.map((c) => ({ domain: c.domain, first_year_cents: c.firstCents, renewal_cents: c.renewCents })),
        message: out.message,
      });
    } catch (err) {
      console.error('[cold-sender] search failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.post('/reply-watch', async (req, res) => {
    try {
      const b = req.body || {};
      const deps = await getDeps();
      const out = await addReplyWatch({ tenantId: b.tenantId, destination: b.destination, confirm: b.confirm === true }, deps);
      const status = out.ok ? 200 : (['bad_tenant', 'bad_destination'].includes(out.error) ? 400 : 409);
      return res.status(status).json(out);
    } catch (err) {
      console.error('[cold-sender] reply-watch failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.get('/:tenantId', async (req, res) => {
    try {
      if (!TENANT_RE.test(req.params.tenantId)) return res.status(400).json({ ok: false, error: 'bad_tenant' });
      const { store } = await getDeps();
      const domain = await store.findDomain(req.params.tenantId);
      if (!domain) return res.json({ ok: true, domain: null, mailboxes: [], send_capacity: null, cap_cents: CAP_CENTS });
      const mailboxes = await store.listMailboxes(domain.cold_sender_domain_id);
      const sending = domain.status === 'active';
      // 28 Oct 2026: the reply watch per mailbox (migration 176); null when it cannot be read yet.
      let watch = null;
      try { watch = typeof store.listReplyWatch === 'function' ? new Map((await store.listReplyWatch(domain.cold_sender_domain_id)).map((w) => [w.address, !!w.reply_watch_forwarder_id])) : null; } catch { watch = null; }
      return res.json({
        ok: true,
        domain: {
          domain: domain.domain, status: domain.status, plan: domain.plan_key, first_year_cents: domain.first_year_cents,
          renewal_cents: domain.renewal_cents, purchased_at: domain.purchased_at, last_error: domain.last_error,
          owner_name: domain.owner_name, reply_to: domain.reply_to, chosen_by_owner: !!domain.chosen_by_owner,
          free_mailboxes: FREE_MAILBOXES, mail_free_until: domain.mail_free_until || null,
        },
        mailboxes: mailboxes.map((m) => ({
          address: m.address, display_name: m.display_name, daily_cap: m.daily_cap, ramp_started_on: m.ramp_started_on,
          status: m.status, forwarding: !!m.forwarder_id, reply_watch: watch ? (watch.get(m.address) ?? false) : null, ...mailboxToday(m),
        })),
        // null until the domain is active: no cold mailboxes yet, so no limit from them.
        send_capacity: sending ? sendCapacity(mailboxes) : null,
        cap_cents: CAP_CENTS,
      });
    } catch (err) {
      console.error('[cold-sender] read failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  return router;
}

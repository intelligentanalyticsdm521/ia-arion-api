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
//   POST /internal/cold-sender/carry-on { tenantId, staff? }
//        (17 Nov 2026) the card's "Check again now" / "Try again now" and
//        staff's "Done, check now": the carry-on for ONE business
//        (lib/coldSenderCarryOn.js runOne), behind the timer's two guards
//        (neverBuy, onlyThisRow) and its single-instance lock. It can never buy.
//        One press a minute per business (429); staff are not limited.
//   POST /internal/cold-sender/mailbox-names { tenantId, mailboxNames }
//        the owner confirms the sending mailbox names (an automatic setup makes
//        no mailbox until then), then the same single-row run
//   POST /internal/cold-sender/resend-confirmation { tenantId }
//        "Send them again": the reply forwarders' confirmation emails, once per
//        10 minutes. Buys nothing.
//   POST /internal/cold-sender/dev-stub { domain, ...knobs }
//        DEV ONLY (lib/hostingerStub.js hostingerStubActive): what a person
//        would do in Hostinger, for the stand-in (lib/coldSenderStub.js). 404
//        anywhere else.
//   GET  /internal/cold-sender/:tenantId   the business's sending domain and
//        mailboxes (never a password), each with today's cap, sends and what is
//        left (the ramp), and send_capacity = the sends left today across them
//        (LUMEN's journey per-run limit); since 17 Nov 2026 also setup: the five
//        steps with who each waits on and since when, the last check, whether
//        it is stuck and its support ticket (lib/coldSenderSteps.js stepsOf)
//
// The door LUMEN calls: x-internal-token = PLATFORM_INTERNAL_TOKEN, fail closed
// (the same guard as /internal/flow-actions).
import express from 'express';
import { flowActionGuard } from './flowActions.js';
import {
  provisionColdSender, searchColdDomain, addReplyWatch, defaultColdSenderDeps, mailboxToday, sendCapacity, FREE_MAILBOXES, CAP_CENTS,
  confirmMailboxNames, resendConfirmation, stepsOf,
} from '../../lib/coldSender.js';
import { runOne, carryOnDeps, withCarryOnLock } from '../../lib/coldSenderCarryOn.js';
import { makeColdSenderTickets } from '../../lib/coldSenderTickets.js';
import { hostingerStubActive } from '../../lib/hostingerStub.js';

/** The timer's single-instance lock around one run (the real seam; tests pass their own). */
async function realLock(fn) {
  const { default: sql } = await import('mssql');
  const { getServicesPool } = await import('../../db/servicesPool.js');
  return withCarryOnLock(await getServicesPool(), sql, fn);
}

const TENANT_RE = /^[0-9a-f-]{36}$/i;

export function createColdSenderRouter({
  env = process.env, getDeps = defaultColdSenderDeps, getCarryDeps = null, getTickets = null, lock = realLock, now = Date.now, limiter = undefined,
} = {}) {
  const carryDeps = getCarryDeps || (getDeps === defaultColdSenderDeps ? () => carryOnDeps(env) : getDeps);
  const ticketsFor = getTickets || (() => makeColdSenderTickets({ env }));
  /** One run for one business under the lock. -> [httpStatus, body] */
  async function runFor(tenantId, { staff = false } = {}) {
    const deps = await carryDeps();
    const tickets = await ticketsFor();
    const got = await lock(() => runOne({ tenantId, deps, tickets, now, staff, ...(limiter ? { limiter } : {}) }));
    if (got.locked) return [409, { ok: false, error: 'running', message: 'A check is running now.' }];
    const out = got.value;
    if (out.ok) return [200, out];
    return [out.error === 'too_soon' ? 429 : (out.error === 'bad_tenant' ? 400 : 409), out];
  }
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
        // 17 Nov 2026: started by buying Leads (JSON boolean). The domain and its records are set up; no mailbox until the owner confirms the names.
        auto: b.auto === true,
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

  router.post('/carry-on', async (req, res) => {
    try {
      const b = req.body || {};
      const [status, body] = await runFor(b.tenantId, { staff: b.staff === true });
      return res.status(status).json(body);
    } catch (err) {
      console.error('[cold-sender] carry-on failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.post('/mailbox-names', async (req, res) => {
    try {
      const b = req.body || {};
      const deps = await getDeps();
      const out = await confirmMailboxNames({ tenantId: b.tenantId, mailboxNames: Array.isArray(b.mailboxNames) ? b.mailboxNames : null }, deps);
      if (!out.ok) return res.status(['bad_tenant', 'bad_mailbox_names'].includes(out.error) ? 400 : 409).json(out);
      // The mailboxes are made at once when email is already on; a failed run never undoes the saved names.
      let run = null;
      try { run = (await runFor(b.tenantId, { staff: true }))[1]; } catch (e) { console.warn('[cold-sender] the run after the names failed:', e.message); }
      return res.json({ ...out, run });
    } catch (err) {
      console.error('[cold-sender] mailbox-names failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  router.post('/resend-confirmation', async (req, res) => {
    try {
      const b = req.body || {};
      const deps = await getDeps();
      const out = await resendConfirmation({ tenantId: b.tenantId }, { ...deps, now });
      return res.status(out.ok ? 200 : (out.error === 'too_soon' ? 429 : (out.error === 'bad_tenant' ? 400 : 409))).json(out);
    } catch (err) {
      console.error('[cold-sender] resend-confirmation failed:', err);
      return res.status(500).json({ ok: false, error: 'internal', message: err.message });
    }
  });

  // DEV ONLY: the stand-in's knobs (what a person would do in Hostinger). A presence check; 404 anywhere else.
  router.post('/dev-stub', async (req, res) => {
    if (!hostingerStubActive(env)) return res.status(404).json({ ok: false, error: 'not_found' });
    const { setColdStub } = await import('../../lib/coldSenderStub.js');
    const b = req.body || {};
    if (!/^[a-z0-9-]+\.(com|net)$/.test(String(b.domain || '').toLowerCase())) return res.status(400).json({ ok: false, error: 'bad_domain' });
    return res.json({ ok: true, stubbed: true, stub: setColdStub(b.domain, b) });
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
          active_at: domain.active_at || null, auto_setup: !!domain.auto_setup,
        },
        // 17 Nov 2026: where the setup really is (never the vendor's error words: last_error stays staff-side above).
        setup: stepsOf(domain, mailboxes, null, now()),
        mailboxes: mailboxes.map((m) => ({
          address: m.address, display_name: m.display_name, daily_cap: m.daily_cap, ramp_started_on: m.ramp_started_on,
          // 19 Nov 2026: why a paused mailbox paused (migration 108's columns; null where they are not read),
          // so the card says Paused and why instead of the ramp day a paused mailbox still has.
          status: m.status, paused_reason: m.paused_reason ?? null, paused_detail: m.paused_detail ?? null, paused_at: m.paused_at ?? null,
          forwarding: !!m.forwarder_id, forwarding_confirmed: m.forwarder_id ? (m.forwarder_confirmed == null ? null : !!m.forwarder_confirmed) : null, reply_watch: watch ? (watch.get(m.address) ?? false) : null, ...mailboxToday(m),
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

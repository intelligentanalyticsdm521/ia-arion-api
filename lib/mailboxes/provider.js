// lib/mailboxes/provider.js - THE business mailbox provider interface
// (PLAN_IDA_WORK_2026-11-10 item 7.7). One shape, two implementations:
//
//   hostinger  IA's Hostinger account (memory reference_hostinger_api_in_arion:
//              lib/hostinger.js, HOSTINGER_API_TOKEN). Every purchase goes
//              through IA's account (feedback_purchases_through_ia_hostinger).
//   stub       the dev stand-in (lib/hostingerStub.js hostingerStubActive: the
//              same three presence checks). Nothing exists at Hostinger; every
//              answer says stubbed: true.
//
// THE SHAPE (every method answers, none throws):
//   findOrder(domain)              -> { ok, state: 'none'|'pending_setup'|'active'|'suspended', order }
//   orderPlan(orderId)             -> { ok, plan }
//   listMailboxes(orderId)         -> { ok, mailboxes: [{ id, address, status, usage }] }
//   createMailbox({ orderId, localPart, password })  WRITE -> { ok, mailbox } | { ok:false, dryRun, wouldCall }
//   setPassword({ mailboxId, password })             WRITE
//   deleteMailbox({ mailboxId })                     WRITE
//
// WHAT THE HOSTINGER API CAN AND CANNOT DO (OpenAPI 2.8.0, read 10 Nov 2026):
//   CAN    list mail orders (GET /api/mail/v1/orders?domain=), read an order's
//          plan and quotas (GET .../orders/{id}/plan), list, create and delete
//          mailboxes in an order, change a mailbox password.
//   CANNOT attach a domain to a mail order (an order bought through
//          POST /api/billing/v1/orders arrives 'pending_setup'; the docs say
//          product setup is done in hPanel), add seats to an order, or read
//          the order's DKIM keys (Hostinger's DKIM is three fixed CNAMEs, dns.js).
//   NEVER  called here: POST /api/billing/v1/orders (buying the email plan).
//          Buying stays a person's step in hPanel on IA's account (the manual
//          fallback in provision.js says exactly which).
//
// WRITES ARE A DRY RUN unless MAILBOX_WRITES=live is set on the hosted app
// (presence, never absence: reference_absence_based_guards_fail_open) AND the
// process is not on a local database (realPurchaseRefusal). A dry run answers
// what it would have called, with the password redacted, and changes nothing.

import { hostingerStubActive, realPurchaseRefusal } from '../hostingerStub.js';

/** May a real Hostinger mailbox write happen in this process? null = yes, else the reason it may not. */
export function writeRefusal(env = process.env) {
  if (String(env.MAILBOX_WRITES || '').trim().toLowerCase() !== 'live') return 'MAILBOX_WRITES is not "live": mailbox changes are a dry run here.';
  return realPurchaseRefusal(env);
}

function orderState(o) {
  const s = String(o?.status || '').toLowerCase();
  return ['pending_setup', 'active', 'suspended'].includes(s) ? s : 'none';
}

/** The order for exactly this domain: an active one first, else any. PURE. */
export function pickOrder(orders, domain) {
  const d = String(domain || '').toLowerCase();
  const mine = (Array.isArray(orders) ? orders : []).filter((o) => String(o?.domain?.name || '').toLowerCase() === d);
  return mine.find((o) => o.status === 'active') || mine[0] || null;
}

const redact = (body) => (body && body.password ? { ...body, password: '[redacted]' } : body);

export function hostingerMailboxProvider({ hostinger, env = process.env } = {}) {
  if (!hostinger) throw new Error('hostingerMailboxProvider needs the lib/hostinger.js module');
  const dry = (method, path, body) => ({ ok: false, dryRun: true, reason: writeRefusal(env), wouldCall: { method, path, body: redact(body) } });
  return {
    name: 'hostinger',
    async findOrder(domain) {
      const orders = await hostinger.listMailOrders({ domain });
      if (orders === null) return { ok: false, error: 'Hostinger did not answer the mail order list' };
      const order = pickOrder(orders, domain);
      return { ok: true, state: order ? orderState(order) : 'none', order };
    },
    async orderPlan(orderId) {
      const plan = await hostinger.getMailOrderPlan(orderId);
      return plan ? { ok: true, plan } : { ok: false, error: 'Hostinger did not answer the order plan' };
    },
    async listMailboxes(orderId) {
      const list = await hostinger.listMailboxes(orderId);
      return list === null ? { ok: false, error: 'Hostinger did not answer the mailbox list' } : { ok: true, mailboxes: list };
    },
    async createMailbox({ orderId, localPart, password }) {
      const path = `/api/mail/v1/orders/${orderId}/mailboxes`;
      if (writeRefusal(env)) return dry('POST', path, { local_part: localPart, password });
      const r = await hostinger.createMailbox({ orderId, localPart, password });
      return r && r.ok ? { ok: true, mailbox: r.data } : { ok: false, error: r?.error || 'no answer', status: r?.status || null };
    },
    async setPassword({ mailboxId, password }) {
      const path = `/api/mail/v1/mailboxes/${mailboxId}/password`;
      if (writeRefusal(env)) return dry('PATCH', path, { password });
      const r = await hostinger.changeMailboxPassword(mailboxId, password);
      return r && r.ok ? { ok: true } : { ok: false, error: r?.error || 'no answer', status: r?.status || null };
    },
    async deleteMailbox({ mailboxId }) {
      const path = `/api/mail/v1/mailboxes/${mailboxId}`;
      if (writeRefusal(env)) return dry('DELETE', path, null);
      const r = await hostinger.deleteMailbox(mailboxId);
      return r && r.ok ? { ok: true } : { ok: false, error: r?.error || 'no answer', status: r?.status || null };
    },
  };
}

/**
 * The dev stand-in: an in-memory Hostinger with one active Starter order per
 * domain (a domain with "noorder" in it has none; "pending" is waiting for
 * setup), so every branch of the flow can be clicked on dev.
 */
export function stubMailboxProvider({ seats = 10 } = {}) {
  const boxes = new Map(); // orderId -> [{ id, address, status }]
  const bought = new Set(); // domains IA 'bought' email for in hPanel (setUpInHpanel)
  let n = 0;
  const orderFor = (domain) => {
    const d = String(domain || '').toLowerCase();
    if (/noorder/.test(d) && !bought.has(d)) return null;
    return { id: `stub-order-${d}`, status: /pending/.test(d) && !bought.has(d) ? 'pending_setup' : 'active', seats, domain: { name: d }, plan: { name: 'hostinger_business_starter', title: 'Business Starter (stand-in)' } };
  };
  return {
    name: 'stub',
    stubbed: true,
    /** Dev only: what IA does by hand in hPanel (buy and set up the domain's email). */
    setUpInHpanel(domain) { bought.add(String(domain || '').toLowerCase()); },
    async findOrder(domain) {
      const order = orderFor(domain);
      return { ok: true, stubbed: true, state: order ? orderState(order) : 'none', order };
    },
    async orderPlan() {
      return { ok: true, stubbed: true, plan: { title: 'Business Starter (stand-in)', domain: { mailbox_quota: seats }, mailbox: { storage_quota: 10240, rate_limit_outbound: '1000/86400', max_outbound_recipient_limit: 100 } } };
    },
    async listMailboxes(orderId) {
      return { ok: true, stubbed: true, mailboxes: [...(boxes.get(orderId) || [])] };
    },
    async createMailbox({ orderId, localPart }) {
      const domain = String(orderId).replace(/^stub-order-/, '');
      const list = boxes.get(orderId) || [];
      const address = `${localPart}@${domain}`;
      if (list.some((m) => m.address === address)) return { ok: false, stubbed: true, status: 409, error: 'mailbox already exists' };
      const mailbox = { id: `stub-mbx-${++n}`, address, status: 'active', usage: { storage_used: 0, storage_quota: 10485760 } };
      boxes.set(orderId, [...list, mailbox]);
      return { ok: true, stubbed: true, mailbox };
    },
    async setPassword() { return { ok: true, stubbed: true }; },
    async deleteMailbox({ mailboxId }) {
      for (const [k, list] of boxes) boxes.set(k, list.filter((m) => m.id !== mailboxId));
      return { ok: true, stubbed: true };
    },
  };
}

let _stub = null;

/** The provider for this process: the stand-in on a dev box with the flag, else IA's Hostinger account. */
export async function mailboxProvider(env = process.env, deps = {}) {
  if (hostingerStubActive(env)) return (_stub = _stub || stubMailboxProvider());
  const hostinger = deps.hostinger || await import('../hostinger.js');
  return hostingerMailboxProvider({ hostinger, env });
}

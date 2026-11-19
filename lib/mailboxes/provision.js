// lib/mailboxes/provision.js - a business's own mailboxes, made in IA's
// Hostinger account (PLAN_IDA_WORK_2026-11-10 item 7.7, DECIDED).
//
//   listBusinessMailboxes   what the Mailboxes page reads: the allowance (catalog),
//                           the limits shown (the order's plan, else settings),
//                           each mailbox and where it is, and the DNS the domain
//                           needs (MX, SPF, DKIM, DMARC) against its zone today
//   requestMailbox          the entitlement check, then the mail order, then the
//                           mailbox; the password comes back ONCE and is kept nowhere
//   retryMailbox            the same steps again for a mailbox that waited on a
//                           manual step (IA did it in hPanel)
//   resetPassword / removeMailbox
//
// THE MANUAL FALLBACK. The Hostinger API makes mailboxes inside a mail order but
// cannot buy or set one up for a domain on our behalf without a purchase call we
// never make (provider.js says exactly what the API can and cannot do). So:
//   no order for the domain        -> 'needs_mail_order': IA buys Hostinger Email
//                                     (Business Starter) for the domain in IA's
//                                     hPanel; the business is never charged by
//                                     Hostinger, only by IDA (its plan or $5 a month)
//   order waiting for its domain   -> 'needs_domain_setup': IA finishes the
//                                     order's domain setup in hPanel
//   every seat in the order used   -> 'needs_more_seats': IA adds a seat in hPanel
// Each is a row the owner sees as "IDA is setting this up" and IDA staff see as a
// to-do; "Try again" (retryMailbox) finishes it once the step is done. The exact
// hPanel clicks are taken from Hostinger's current help pages when the walk is
// written, never from memory (feedback_vendor_ui_steps_from_docs).
//
// NOTHING HERE BUYS ANYTHING. DNS: the records are returned for the page, and
// where IDA holds the domain's DNS (its zone is in IA's Hostinger account),
// applyMailboxDns adds them, behind the same MAILBOX_WRITES gate as the mailbox
// writes (a dry run until it is "live"); mail that goes elsewhere today is moved
// only on the owner's OK (Switch my mail here, 16 Nov 2026 screens).
// `deps`: { provider, store, getEntitlements, readZone, writeZone, ownDomain, env, now }.

import { mailboxAllowance, mayAddMailbox } from './allowance.js';
import { mailboxLimits, limitsSentence } from './limits.js';
import { dnsPlan, flattenZone, mailboxDnsRecords, dnsRows, zoneWrites } from './dns.js';
import { writeRefusal } from './provider.js';
import { makePassword } from '../coldSender.js';
import { IA_BRAND } from '../brand.js';

const LOCAL_RE = /^(?=[a-z0-9])(?=.*[a-z0-9]$)[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/;   // Hostinger's own pattern
const DOMAIN_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// Addresses mail systems and abuse desks rely on; a business never gets one as a mailbox name.
export const RESERVED_LOCAL = Object.freeze(['postmaster', 'abuse', 'hostmaster', 'webmaster', 'mailer-daemon', 'noreply', 'no-reply']);

export const NEXT_STEPS = Object.freeze({
  needs_mail_order: {
    owner: 'IDA is setting up email for your domain. Your mailbox is ready as soon as that is done; you do not need to do anything.',
    ida: 'Buy Hostinger Email (Business Starter) for this domain in IA\'s Hostinger account (hPanel) and finish its setup, then press Try again.',
  },
  needs_domain_setup: {
    owner: 'IDA is finishing the email setup for your domain. Your mailbox is ready as soon as that is done.',
    ida: 'The domain\'s Hostinger Email order is waiting for its domain: finish its setup in IA\'s hPanel, then press Try again.',
  },
  needs_more_seats: {
    owner: 'IDA is adding room for this mailbox. It is ready as soon as that is done.',
    ida: 'Every seat in this domain\'s Hostinger Email order is used: add a seat in IA\'s hPanel, then press Try again.',
  },
  requested: {
    owner: 'Your mailbox is being made. It is ready in a few minutes.',
    ida: 'Mailbox changes are a dry run on this app (MAILBOX_WRITES is not live). Turn writes on, then press Try again.',
  },
});

/** "Info.Desk " -> "info.desk"; null when it is not a mailbox name Hostinger takes. PURE. */
export function cleanLocalPart(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s || s.length > 50 || !LOCAL_RE.test(s)) return null;
  if (RESERVED_LOCAL.includes(s)) return null;
  return s;
}

/** "https://www.Acme.com/" -> "acme.com"; null when it is not a domain. PURE. */
export function cleanDomain(v) {
  let d = String(v || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '').replace(/\.$/, '');
  return DOMAIN_RE.test(d) ? d : null;
}

async function allowanceFor(tenantId, deps) {
  let payload = null;
  try { payload = await deps.getEntitlements(tenantId); } catch { payload = null; }
  return mailboxAllowance(payload);
}

async function limitsFor(orderId, deps) {
  if (!orderId) return mailboxLimits({ plan: null, env: deps.env });
  const p = await deps.provider.orderPlan(orderId).catch(() => null);
  return mailboxLimits({ plan: p && p.ok ? p.plan : null, env: deps.env });
}

/** The domain's zone as flat records, or null when IDA cannot read it (not in IA's account). */
async function zoneOf(domain, deps) {
  if (!deps.readZone) return null;
  try {
    const zone = await deps.readZone(domain);
    return zone === null || zone === undefined ? null : flattenZone(zone);
  } catch {
    return null;
  }
}

async function dnsFor(domain, deps) {
  const records = mailboxDnsRecords(domain);
  const flat = await zoneOf(domain, deps);
  const plan = flat ? dnsPlan(domain, flat) : null;
  const elsewhere = plan ? plan.conflicts.find((c) => c.type === 'MX') : null;
  return {
    records,
    plan,
    rows: dnsRows(records, plan),
    managed_by_ida: !!plan,
    mail_elsewhere: elsewhere ? elsewhere.message : null,
    ready: plan ? plan.ready : false,
  };
}

/** Is a mailbox write real here? 'stand_in' (dev), 'dry_run' (MAILBOX_WRITES not live) or 'live'. */
function writesMode(deps) {
  if (deps.provider?.name === 'stub') return 'stand_in';
  return writeRefusal(deps.env || {}) ? 'dry_run' : 'live';
}

/** The business's own domain: the mailboxes' domain, else the one its website is on (deps.ownDomain). */
async function domainFor(tenantId, rows, deps, asked = null) {
  const fromRows = cleanDomain(asked || rows[0]?.domain || '');
  if (fromRows) return fromRows;
  if (!deps.ownDomain) return null;
  try { return cleanDomain(await deps.ownDomain(tenantId)); } catch { return null; }
}

function view(row) {
  if (!row) return null;
  const step = NEXT_STEPS[row.status] || null;
  return {
    id: row.business_mailbox_id,
    address: row.address,
    display_name: row.display_name || null,
    status: row.status,
    paid_by: row.paid_by,
    storage_gb: row.storage_quota_mb ? Math.round((row.storage_quota_mb / 1024) * 10) / 10 : null,
    sends_per_day: row.sends_per_day || null,
    next_step: step ? step.owner : null,
    stubbed: row.stubbed === true || row.stubbed === 1,
    created_at: row.created_at,
  };
}

/** The Mailboxes page's answer. */
export async function listBusinessMailboxes({ tenantId, domain = null }, deps) {
  const allowance = await allowanceFor(tenantId, deps);
  const rows = await deps.store.listForTenant(tenantId);
  const d = await domainFor(tenantId, rows, deps, rows.length ? null : domain);
  let order = null;
  if (d) {
    const o = await deps.provider.findOrder(d).catch(() => null);
    order = o && o.ok ? o : null;
  }
  const limits = await limitsFor(order?.order?.id || null, deps);
  return {
    domain: d,
    allowance: { ...allowance, used: rows.length, left: Math.max(0, allowance.total - rows.length) },
    limits: { ...limits, sentence: limitsSentence(limits) },
    mailboxes: rows.map(view),
    order_state: order ? order.state : null,
    dns: d ? await dnsFor(d, deps) : null,
    provider: deps.provider.name,
    writes: writesMode(deps),
  };
}

/** One attempt at making the mailbox, from wherever its row is. Returns the row's new fields + a one-time password. */
async function attempt({ domain, localPart }, deps) {
  const found = await deps.provider.findOrder(domain);
  if (!found || !found.ok) return { status: null, error: found?.error || 'Hostinger did not answer' };
  if (found.state === 'none') return { status: 'needs_mail_order' };
  if (found.state === 'pending_setup') return { status: 'needs_domain_setup', orderId: found.order.id };
  if (found.state === 'suspended') return { status: null, error: 'The email for this domain is suspended at Hostinger. IDA has to look at it before a mailbox can be made.', orderId: found.order.id };
  const orderId = found.order.id;
  const listed = await deps.provider.listMailboxes(orderId);
  if (!listed.ok) return { status: null, error: listed.error, orderId };
  const plan = await deps.provider.orderPlan(orderId).catch(() => null);
  const seats = Number(found.order.seats) || Number(plan?.plan?.domain?.mailbox_quota) || null;
  const address = `${localPart}@${domain}`;
  const existing = listed.mailboxes.find((m) => String(m.address || '').toLowerCase() === address);
  if (existing) return { status: 'active', orderId, mailboxId: existing.id, already: true, plan: plan?.plan || null };
  if (seats !== null && listed.mailboxes.length >= seats) return { status: 'needs_more_seats', orderId };
  const password = makePassword();
  const made = await deps.provider.createMailbox({ orderId, localPart, password });
  if (made.dryRun) return { status: 'requested', orderId, dryRun: true, wouldCall: made.wouldCall, reason: made.reason };
  if (!made.ok) return { status: null, error: `Hostinger refused the mailbox: ${made.error}`, orderId };
  return { status: 'active', orderId, mailboxId: made.mailbox?.id || null, password, plan: plan?.plan || null, stubbed: !!made.stubbed };
}

function quotaFields(plan, env) {
  const l = mailboxLimits({ plan, env });
  return { storageQuotaMb: l.storage_gb ? Math.round(l.storage_gb * 1024) : null, sendsPerDay: l.sends_per_day || null };
}

/**
 * Ask for a mailbox. Answers { ok, status, mailbox, password?, next_step?, code?, message? }.
 * A refusal (plan, name, taken) makes no row; a manual step makes one the owner sees.
 */
export async function requestMailbox({ tenantId, domain, localPart, displayName = null, actor = null }, deps) {
  const d = cleanDomain(domain);
  if (!d) return { ok: false, code: 'bad_domain', message: 'That is not a domain name (for example acmeplumbing.com).' };
  const lp = cleanLocalPart(localPart);
  if (!lp) return { ok: false, code: 'bad_name', message: 'Use letters, numbers, dots, dashes or underscores (for example info or sales), starting and ending with a letter or number.' };
  const allowance = await allowanceFor(tenantId, deps);
  const rows = await deps.store.listForTenant(tenantId);
  if (rows.length && rows.some((r) => r.domain !== d)) {
    return { ok: false, code: 'other_domain', message: `Your mailboxes are on ${rows[0].domain}. Mailboxes on a second domain are not offered yet.` };
  }
  const may = mayAddMailbox(allowance, rows.length);
  if (!may.ok) return { ok: false, code: may.code, message: may.message, allowance };
  const address = `${lp}@${d}`;
  if (await deps.store.findLiveByAddress(address)) return { ok: false, code: 'taken', message: `${address} already exists.` };

  const a = await attempt({ domain: d, localPart: lp }, deps);
  if (!a.status) return { ok: false, code: 'provider_failed', message: a.error };
  const q = quotaFields(a.plan || null, deps.env);
  const row = await deps.store.insert({
    tenantId, domain: d, localPart: lp, address, displayName,
    provider: deps.provider.name === 'stub' ? 'stub' : 'hostinger',
    providerOrderId: a.orderId || null, providerMailboxId: a.mailboxId || null,
    status: a.status, statusDetail: a.dryRun ? `dry run: ${a.reason}` : (NEXT_STEPS[a.status]?.ida || null),
    paidBy: may.paidBy, ...q, stubbed: deps.provider.name === 'stub', createdBy: actor,
  });
  const dnsState = a.status === 'active' ? await addRecordsQuietly(tenantId, deps) : null;
  return {
    ok: true,
    status: a.status,
    mailbox: view(row),
    ...(dnsState ? { dns: dnsState } : {}),
    ...(a.password ? { password: a.password, password_note: 'Shown once. Write it down now: IDA does not keep it. You can set a new one at any time.' } : {}),
    ...(NEXT_STEPS[a.status] && a.status !== 'active' ? { next_step: NEXT_STEPS[a.status].owner } : {}),
    ...(a.dryRun ? { dryRun: true, wouldCall: a.wouldCall } : {}),
  };
}

/** Try a waiting mailbox again (IA did the hPanel step). */
export async function retryMailbox({ tenantId, id }, deps) {
  const row = await deps.store.get(tenantId, id);
  if (!row) return { ok: false, code: 'not_found', message: 'That mailbox was not found.' };
  if (row.status === 'active' || row.status === 'removed') return { ok: true, status: row.status, mailbox: view(row) };
  const a = await attempt({ domain: row.domain, localPart: row.local_part }, deps);
  if (!a.status) {
    await deps.store.update(row.business_mailbox_id, { statusDetail: a.error });
    return { ok: false, code: 'provider_failed', message: a.error };
  }
  const q = quotaFields(a.plan || null, deps.env);
  const up = await deps.store.update(row.business_mailbox_id, {
    status: a.status, providerOrderId: a.orderId || row.provider_order_id || null, providerMailboxId: a.mailboxId || null,
    statusDetail: a.dryRun ? `dry run: ${a.reason}` : (NEXT_STEPS[a.status]?.ida || null),
    ...(a.status === 'active' ? q : {}),
  });
  const dnsState = a.status === 'active' ? await addRecordsQuietly(tenantId, deps) : null;
  return {
    ok: true, status: a.status, mailbox: view(up),
    ...(dnsState ? { dns: dnsState } : {}),
    ...(a.password ? { password: a.password, password_note: 'Shown once. Write it down now: IDA does not keep it. You can set a new one at any time.' } : {}),
    ...(a.dryRun ? { dryRun: true, wouldCall: a.wouldCall } : {}),
  };
}

/** A new password for an active mailbox, answered once. */
export async function resetPassword({ tenantId, id }, deps) {
  const row = await deps.store.get(tenantId, id);
  if (!row || row.status !== 'active' || !row.provider_mailbox_id) return { ok: false, code: 'not_active', message: 'Only a mailbox that is ready can get a new password.' };
  const password = makePassword();
  const r = await deps.provider.setPassword({ mailboxId: row.provider_mailbox_id, password });
  if (r.dryRun) return { ok: false, code: 'dry_run', dryRun: true, wouldCall: r.wouldCall, message: 'Mailbox changes are switched off here, so the password was not changed.' };
  if (!r.ok) return { ok: false, code: 'provider_failed', message: `Hostinger refused the new password: ${r.error}` };
  return { ok: true, password, password_note: 'Shown once. Write it down now: IDA does not keep it.' };
}

/** Remove a mailbox (Hostinger keeps it restorable for a while; the row stays as the record). */
export async function removeMailbox({ tenantId, id, actor = null }, deps) {
  const row = await deps.store.get(tenantId, id);
  if (!row || row.status === 'removed') return { ok: false, code: 'not_found', message: 'That mailbox was not found.' };
  if (row.provider_mailbox_id) {
    const r = await deps.provider.deleteMailbox({ mailboxId: row.provider_mailbox_id });
    if (r.dryRun) return { ok: false, code: 'dry_run', dryRun: true, wouldCall: r.wouldCall, message: 'Mailbox changes are switched off here, so nothing was removed.' };
    if (!r.ok) return { ok: false, code: 'provider_failed', message: `Hostinger refused to remove it: ${r.error}` };
  }
  const up = await deps.store.update(row.business_mailbox_id, { status: 'removed', removedBy: actor || 'unknown' });
  return { ok: true, status: 'removed', mailbox: view(up) };
}

/**
 * Add the domain's email records where IDA holds its DNS (screen 3). `switchMail`
 * is the owner's OK to move mail that goes elsewhere today (Switch my mail here);
 * without it an MX elsewhere is never touched. Behind the MAILBOX_WRITES gate:
 * a dry run answers what it would write and changes nothing.
 * Answers { ok, written, ready } or { ok: false, code, message, dryRun?, wouldCall? }.
 */
export async function applyMailboxDns({ tenantId, switchMail = false }, deps) {
  const rows = await deps.store.listForTenant(tenantId);
  const d = await domainFor(tenantId, rows, deps);
  if (!d) return { ok: false, code: 'no_domain', message: 'Your business has no domain of its own yet, so there are no email records to add.' };
  const flat = await zoneOf(d, deps);
  if (!flat) return { ok: false, code: 'not_ida_dns', message: `IDA does not look after the records for ${d}. Add them where your domain is managed.` };
  const { writes, needsOk } = zoneWrites(d, flat, { switchMail: switchMail === true });
  if (needsOk) return { ok: false, code: 'needs_ok', message: `Mail for ${d} goes somewhere else today. Nothing was changed: press Switch my mail here to move it.` };
  if (!writes.length) return { ok: true, written: 0, ready: true, domain: d };
  const refusal = writeRefusal(deps.env || {});
  if (refusal) {
    return {
      ok: false, code: 'dry_run', dryRun: true,
      message: 'Mailbox changes are switched off here, so no email record was changed.',
      wouldCall: writes.map((w) => ({ method: 'PUT', path: `/api/dns/v1/zones/${d}`, body: { zone: w.records, overwrite: w.overwrite } })),
    };
  }
  if (!deps.writeZone) return { ok: false, code: 'provider_failed', message: 'The email records could not be written just now. Try again in a minute.' };
  let written = 0;
  for (const w of writes) {
    const r = await deps.writeZone(d, w.records, w.overwrite);
    if (!r || !r.ok) return { ok: false, code: 'provider_failed', message: `The email records were not all written (${r?.error || 'no answer'}). Try again in a minute.`, written };
    written += w.records.length;
  }
  return { ok: true, written, ready: true, domain: d };
}

/** After a mailbox is made: add the records IDA can add without asking (never the MX move). */
async function addRecordsQuietly(tenantId, deps) {
  try {
    const r = await applyMailboxDns({ tenantId, switchMail: false }, deps);
    return r.ok ? 'added' : r.code;
  } catch {
    return 'provider_failed';
  }
}

/* ── IDA staff: mailboxes waiting for a Hostinger step (screen 4) ──────────── */

export const WAITING_STATUSES = Object.freeze(['needs_mail_order', 'needs_domain_setup', 'needs_more_seats', 'requested']);

/** Every business's mailbox waiting for a step, oldest first, with what IA does. `deps.businessNames(ids)` -> Map. */
export async function listWaitingMailboxes(deps) {
  const rows = await deps.store.listWaiting(WAITING_STATUSES);
  let names = new Map();
  if (deps.businessNames && rows.length) {
    try { names = await deps.businessNames([...new Set(rows.map((r) => r.tenant_id))]); } catch { names = new Map(); }
  }
  return rows.map((r) => ({
    id: r.business_mailbox_id,
    business_id: r.tenant_id,
    business: names.get(String(r.tenant_id).toLowerCase()) || names.get(r.tenant_id) || null,
    address: r.address,
    status: r.status,
    step: NEXT_STEPS[r.status] ? NEXT_STEPS[r.status].ida : (r.status_detail || null),
    detail: r.status_detail || null,
    created_at: r.created_at,
  }));
}

/* ── IDA staff: cold sending domains waiting on a person (17 Nov 2026) ────────
 * Scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17 section 8, mockup state
 * M. A bought cold domain waiting for email to be turned on in Hostinger was
 * told to nobody (IA's own sat 15 days). It now has a row here, next to the
 * business mailboxes, with the one step and "Done, check now". */

const COLD_PLAN_LABEL = Object.freeze({ essentials: 'Essentials', growth: 'Growth', authority: 'Authority' });
const COLD_MAILBOXES = Object.freeze({ essentials: 1, growth: 2, authority: 3 });

/** What IA does in Hostinger for a cold domain on `step`, in staff's words (they may name Hostinger). PURE. */
export function coldSenderStaffStep(row, step) {
  const n = COLD_MAILBOXES[String(row?.plan_key || '').toLowerCase()] || 0;
  const boxes = `${n} mailbox${n === 1 ? '' : 'es'}`;
  if (row?.status === 'failed') return 'Setup stopped: its support ticket has been open 14 days. Contact the owner, then fix the row by hand.';
  if (step === 3) return `Turn email on for this domain in ${IA_BRAND.platformShortName}'s Hostinger account: claim its free email (or Starter Business Email with ${boxes}). Create no mailboxes. Then press Done, check now.`;
  if (/quota|seat|limit/i.test(String(row?.last_error || ''))) return `This domain's Hostinger Email order needs more seats (${boxes} in all): add them in ${IA_BRAND.platformShortName}'s Hostinger account, then press Done, check now.`;
  return `A mailbox was refused. Read the reason below, fix it in ${IA_BRAND.platformShortName}'s Hostinger account, then press Done, check now.`;
}

/**
 * Cold sending domains a person may have to help: waiting for email to be
 * turned on (step 3), a refused mailbox (step 4), or stopped. Never one that
 * waits on its owner's mailbox names. `deps.coldStore` = lib/coldSender.js
 * makeColdSenderStore; `deps.coldSteps(row, now)` = stepsOf.
 */
export async function listWaitingColdSenders(deps, now = Date.now()) {
  if (!deps.coldStore || typeof deps.coldStore.listWaitingDomains !== 'function') return [];
  const rows = await deps.coldStore.listWaitingDomains();
  let names = new Map();
  if (deps.businessNames && rows.length) {
    try { names = await deps.businessNames([...new Set(rows.map((r) => r.tenant_id))]); } catch { names = new Map(); }
  }
  const out = [];
  for (const r of rows) {
    const s = deps.coldSteps ? deps.coldSteps(r, now) : null;
    const step = s?.current || (r.mail_order_id ? 4 : 3);
    const refused = /^Mailbox\s/i.test(String(r.last_error || ''));
    if (r.status !== 'failed' && step === 4 && !refused) continue; // being made, or waiting on the owner's names
    const plan = String(r.plan_key || '').toLowerCase();
    const n = COLD_MAILBOXES[plan] || 0;
    out.push({
      kind: 'cold_sender',
      id: `cold-${r.cold_sender_domain_id}`,
      business_id: r.tenant_id,
      business: names.get(String(r.tenant_id).toLowerCase()) || names.get(r.tenant_id) || null,
      address: r.domain,
      label: `Cold sender: ${n} mailbox${n === 1 ? '' : 'es'} (${COLD_PLAN_LABEL[plan] || plan || 'no plan'})`,
      status: r.status === 'failed' ? 'stopped' : (step === 3 ? 'needs_mail_order' : 'mailbox_refused'),
      step: coldSenderStaffStep(r, step),
      detail: r.last_error || null,
      created_at: s?.since || r.step_since || r.updated_at,
      last_checked_at: r.last_checked_at || null,
      stuck: !!s?.stuck,
      ticket_ref: s?.ticket?.ref || null,
    });
  }
  return out;
}

/**
 * IDA staff press Try again. The password made with the mailbox is never shown
 * to staff: the owner sets one with New password on their Mailboxes page.
 */
export async function staffRetryMailbox({ id }, deps) {
  const row = await deps.store.getById(id);
  if (!row) return { ok: false, code: 'not_found', message: 'That mailbox was not found.' };
  const out = await retryMailbox({ tenantId: row.tenant_id, id }, deps);
  if (!out.ok) return out;
  const { password, password_note, ...rest } = out;
  return {
    ...rest,
    ...(out.status === 'active' ? { note: 'The mailbox is ready. Its owner sets its password with New password on their Mailboxes page.' } : {}),
  };
}

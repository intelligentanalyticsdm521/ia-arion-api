// lib/coldSenderCarryOn.js — carries a bought cold sending domain on to
// 'active' by itself (production 2 Nov 2026: Brandon's OK, set up bought
// intelligentanalyticsdm.net, Hostinger answered "payment still processing",
// the row sat at 'payment_pending' and nothing ever called provisionColdSender
// again, so the Lead Journey's Publish stayed locked).
//
// Every 10 minutes (and once a minute after start), for each
// arion.cold_sender_domain row in CARRY_ON_STATUSES that changed in the last
// WINDOW_DAYS days, provisionColdSender runs again with confirm: true and the
// args rebuilt from what the row stores. Its later blocks do the work
// (payment_pending -> domain active -> privacy/lock -> purchased -> DNS ->
// dns_set -> mail order -> mailboxes -> forwarders -> active).
//
// IT NEVER BUYS. An existing row skips the Buy block; on top of that the
// runner (1) hands provisionColdSender a store whose findDomain throws unless
// it answers with THIS row in a carry-on status (a row retired or replaced
// between the list and the call stops before any search), and (2) a Hostinger
// client whose purchaseDomain refuses. Both are pinned by tests and
// mutation-checked (test/cold-sender-carry-on.test.mjs).
//
// One business's failure never stops the others. Each step result is logged
// with the domain (never a password: results carry addresses only). A result
// that is not ok and did not write last_error itself writes it here. A row in
// the same status for 24 h+ logs one warning a day.
//
// TRUE STATUS, RETRY, TICKET (17 Nov 2026; scope
// SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17 sections 6 and 7):
//   - every run stamps last_checked_at and counts the try (the card's "Last
//     checked", "Tried n times");
//   - runOne(tenantId) is the SAME run for ONE business, behind the same two
//     guards: the card's "Check again now" / "Try again now" and staff's "Done,
//     check now". It can never buy, so it can never buy twice;
//   - a row on the same step past its limit (lib/coldSenderSteps.js: machines 2
//     hours, our team 1 business day; the owner's steps never) opens ONE
//     support ticket through LUMEN (lib/coldSenderTickets.js) and keeps its
//     reference; a failed ticket call stores nothing and is tried again on the
//     next pass; the ticket is finished when its step is passed;
//   - a ticket open 14 days with no progress sets the row 'failed' ("Setup
//     stopped"); a failed row is never carried on and never bought over;
//   - an 'active' row whose reply forwarders are not all confirmed is read
//     again (runConfirmations), and its owner gets ONE reminder after 3 days.
//
// Single instance: the whole pass holds sp_getapplock (Transaction owner,
// timeout 0) on COLD_SENDER_CARRY_ON_LOCK, the same lock pattern as
// lib/audit/runs.js; a second instance (or an overlapping pass) skips. Kill
// switch: COLD_SENDER_CARRY_ON_DISABLED=1.

import { provisionColdSender, cleanMailboxNames, mailboxCountFor, refreshForwarders } from './coldSender.js';
import { stepsOf, currentStep, STOP_AFTER_TICKET_MS, OWNER_REMINDER_MS } from './coldSenderSteps.js';
import { stuckTicket } from './coldSenderTickets.js';

export const CARRY_ON_STATUSES = Object.freeze(['payment_pending', 'purchased', 'dns_set', 'needs_mail_order']);
export const WINDOW_DAYS = 14;
// A row waiting on a PERSON (the email order bought in hPanel) never ages out
// (D-COLD-SENDER-RETRY-AGES-OUT, 17 Nov 2026: IA's row last changed 13 Nov and
// would have stopped being retried on 27 Nov while Brandon is away; whenever
// the order is bought, the mailboxes must still be made by themselves).
export const NEVER_AGES = Object.freeze(['needs_mail_order']);
export const STUCK_MS = 24 * 60 * 60 * 1000;
export const FIRST_MS = 60 * 1000;
export const EVERY_MS = 10 * 60 * 1000;
export const COLD_SENDER_CARRY_ON_LOCK = 'arion-cold-sender-carry-on';

// provisionColdSender results that already wrote last_error on the row.
// row_changed: the listed row is no longer the business's carry-on row; nothing ran, nothing to write on it.
const WRITES_OWN_ERROR = new Set(['dns_failed', 'needs_mail_order', 'mailbox_failed', 'row_changed']);

class RowChanged extends Error {}

const TAG = '[cold-sender-carry-on]';
const ms = (v) => (v instanceof Date ? v.getTime() : Date.parse(v));

/**
 * The rows to carry on: a carry-on status, changed less than WINDOW_DAYS ago
 * (a NEVER_AGES status at any age),
 * one per business (its newest). The SQL filters the same way; this is the
 * rule the tests pin. PURE.
 */
export function pickRows(rows, now = Date.now()) {
  const since = now - WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const out = [];
  const seen = new Set();
  const sorted = [...(Array.isArray(rows) ? rows : [])].sort((a, b) => (ms(b.created_at) || 0) - (ms(a.created_at) || 0));
  for (const r of sorted) {
    if (!r || !CARRY_ON_STATUSES.includes(r.status)) continue;
    const t = ms(r.updated_at);
    if (!NEVER_AGES.includes(r.status) && (!Number.isFinite(t) || t < since)) continue;
    const tenant = String(r.tenant_id || '').toLowerCase();
    if (!tenant || seen.has(tenant)) continue;
    seen.add(tenant);
    out.push(r);
  }
  return out;
}

/**
 * provisionColdSender's args from the row, as LUMEN's provisionArgs builds
 * them (release-lumen src/routes/coldSendingDomain.js): forwardTo is
 * https://<business domain>; replyTo, ownerName, postalAddress are the ones
 * stored at purchase; LUMEN sends no dmarcReportTo, so neither does this.
 * replyWatchTo is the reply watch address the row keeps (reply_watch_to,
 * migration 176; 17 Nov 2026), so the mailboxes made here get the forwarder.
 * PURE.
 */
export function argsFromRow(row) {
  const plan = String(row.plan_key || '').toLowerCase();
  let names;
  try { names = row.mailbox_names ? cleanMailboxNames(JSON.parse(row.mailbox_names), mailboxCountFor(plan)) : null; } catch { names = null; }
  const businessDomain = row.business_domain || null;
  return {
    tenantId: String(row.tenant_id),
    plan,
    businessDomain,
    ownerName: row.owner_name || null,
    replyTo: row.reply_to || null,
    forwardTo: businessDomain ? `https://${businessDomain}` : null,
    postalAddress: row.postal_address || null,
    ...(names ? { mailboxNames: names } : {}),
    ...(row.whois_profile_id ? { whoisProfileId: Number(row.whois_profile_id) } : {}),
    ...(row.reply_watch_to ? { replyWatchTo: String(row.reply_watch_to) } : {}),
    expectDomain: row.domain,
    confirm: true,
  };
}

/** A Hostinger client whose purchaseDomain always refuses (the carry-on never buys). */
export function neverBuy(hostinger, log = () => {}) {
  return {
    ...hostinger,
    async purchaseDomain(a) {
      log(`${TAG} REFUSED a purchase of ${a?.domain || '?'}: the carry-on never buys`);
      return { ok: false, error: 'carry_on_never_buys' };
    },
  };
}

/**
 * A store whose findDomain answers only with THIS row, still in a carry-on
 * status (or just turned 'active', which provisionColdSender answers as
 * already set up); anything else throws (no search, no buy).
 */
export function onlyThisRow(store, row) {
  return {
    ...store,
    async findDomain(tenantId) {
      const found = await store.findDomain(tenantId);
      if (!found || found.cold_sender_domain_id !== row.cold_sender_domain_id || ![...CARRY_ON_STATUSES, 'active'].includes(found.status)) {
        throw new RowChanged(`${row.domain} is no longer the business's sending domain in a carry-on status (now ${found ? `${found.domain} ${found.status}` : 'none'}); nothing was run`);
      }
      return found;
    },
  };
}

/**
 * One pass over every row to carry on.
 * @param {object} o
 * @param {Function} o.listRows   async () => rows (SQL: listCarryOnRows)
 * @param {object}   o.deps       provisionColdSender's { hostinger, store, env, log }
 * @param {Function} [o.provision] test seam, default provisionColdSender
 * @param {Map}      [o.warned]   `${id}:${status}` -> ms of the last stuck warning
 */
export async function runColdSenderCarryOn({ listRows, deps, provision = provisionColdSender, log = console.log, warn = console.warn, now = Date.now, warned = new Map(), tickets = null }) {
  const summary = { rows: 0, advanced: 0, waiting: 0, failed: 0, results: [] };
  let rows;
  try {
    rows = pickRows(await listRows(), now());
  } catch (err) {
    warn(`${TAG} could not list the rows: ${err.message}`);
    return { ...summary, error: err.message };
  }
  summary.rows = rows.length;
  for (const row of rows) {
    const r = await carryOnRow(row, { deps, provision, log, warn, now, warned, tickets });
    if (!r.ok) summary.failed += 1;
    else if (r.after !== r.before) summary.advanced += 1;
    else summary.waiting += 1;
    summary.results.push({ domain: r.domain, before: r.before, after: r.after, ok: r.ok, error: r.error });
  }
  return summary;
}

/**
 * The carry-on for ONE listed row: the run (never buys, only this row), the
 * stamp, then the stuck rules. Never throws.
 * @returns {{ domain, before, after, ok, error, message }}
 */
export async function carryOnRow(row, { deps, provision = provisionColdSender, log = console.log, warn = console.warn, now = Date.now, warned = new Map(), tickets = null }) {
  {
    const domain = row.domain;
    const before = row.status;
    const t = now();
    const changed = ms(row.updated_at);
    const key = `${row.cold_sender_domain_id}:${before}`;
    if (Number.isFinite(changed) && t - changed >= STUCK_MS && !(t - (warned.get(key) || 0) < STUCK_MS)) {
      warned.set(key, t);
      warn(`${TAG} ${domain} has been '${before}' for ${Math.floor((t - changed) / 3600000)} h (since ${new Date(changed).toISOString()})${row.last_error ? `; last error: ${row.last_error}` : ''}`);
    }
    let out;
    try {
      out = await provision(argsFromRow(row), {
        ...deps,
        hostinger: neverBuy(deps.hostinger, warn),
        store: onlyThisRow(deps.store, row),
        log: deps.log || log,
      });
    } catch (err) {
      out = { ok: false, error: err instanceof RowChanged ? 'row_changed' : 'threw', message: err.message };
    }
    const after = out?.status || (out?.already ? 'active' : before);
    log(`${TAG} ${domain}: ${before} -> ${after} | ${out?.ok ? 'ok' : `not ok (${out?.error || 'no answer'})`} | ${out?.message || ''}`);
    if (!out?.ok && !WRITES_OWN_ERROR.has(out?.error)) {
      await deps.store.updateDomain(row.cold_sender_domain_id, { lastError: `carry-on: ${out?.error || 'no answer'}: ${out?.message || ''}` })
        .catch((e) => warn(`${TAG} ${domain}: could not write last_error: ${e.message}`));
    }
    const result = { domain, before, after, ok: !!out?.ok, error: out?.ok ? null : (out?.error || null), message: out?.message || null };
    if (out?.error === 'row_changed') return result;
    // The stamp the card reads ("Last checked", "Tried n times"); a missing column (before migration 177) is not an error.
    if (typeof deps.store.touchChecked === 'function') {
      await deps.store.touchChecked(row.cold_sender_domain_id, { tried: after === before }).catch((e) => warn(`${TAG} ${domain}: could not stamp the check: ${e.message}`));
    }
    await stuckRules(row, { deps, tickets, log, warn, now }).catch((e) => warn(`${TAG} ${domain}: the stuck rules failed: ${e.message}`));
    return result;
  }
}

/**
 * After a run: finish a ticket whose step was passed, open ONE for a step past
 * its limit, stop a row whose ticket has been open 14 days. `tickets` =
 * lib/coldSenderTickets.js makeColdSenderTickets (null: no ticket door, nothing
 * is stored and nothing is claimed).
 */
export async function stuckRules(listed, { deps, tickets, log = console.log, warn = console.warn, now = Date.now }) {
  const store = deps.store;
  if (!tickets || typeof store.setTicket !== 'function') return { did: 'nothing' };
  const row = (await store.findDomain(String(listed.tenant_id))) || null;
  if (!row || row.cold_sender_domain_id !== listed.cold_sender_domain_id) return { did: 'nothing' };
  const t = now();
  const boxes = row.status === 'active' ? ((await store.listMailboxes(row.cold_sender_domain_id)) || []) : [];
  const s = stepsOf(row, boxes, null, t);
  const step = row.status === 'active' ? 5 : (s?.current || currentStep(row));
  // 1. The ticket's step was passed (or everything finished): say so on the ticket and let it go.
  if (row.stuck_ticket_ref && row.status !== 'failed' && (row.status === 'active' || step > Number(row.stuck_ticket_step || 0))) {
    const note = row.status === 'active'
      ? `Finished by itself on ${new Date(t).toISOString()}: ${row.domain} is ready to send.`
      : `Step ${row.stuck_ticket_step} finished on ${new Date(t).toISOString()}; ${row.domain} moved on to step ${step}.`;
    const done = await tickets.finish({ tenantId: String(row.tenant_id), id: String(row.stuck_ticket_ref), note });
    if (!done?.ok) { warn(`${TAG} ${row.domain}: could not finish ticket ${row.stuck_ticket_ref}: ${done?.error || 'no answer'}`); return { did: 'finish_failed' }; }
    await store.setTicket(row.cold_sender_domain_id, { ref: null });
    log(`${TAG} ${row.domain}: ticket ${row.stuck_ticket_ref} finished`);
    return { did: 'finished' };
  }
  if (!s || row.status === 'active' || row.status === 'failed') return { did: 'nothing' };
  // 2. A ticket open 14 days with no progress: the setup stops; a person has it.
  if (row.stuck_ticket_ref && Number(row.stuck_ticket_step) === step) {
    const opened = ms(row.stuck_ticket_at);
    if (Number.isFinite(opened) && t - opened >= STOP_AFTER_TICKET_MS) {
      await store.updateDomain(row.cold_sender_domain_id, { status: 'failed' });
      warn(`${TAG} ${row.domain}: stopped at step ${step}; ticket ${row.stuck_ticket_ref} has been open 14 days`);
      return { did: 'stopped' };
    }
    return { did: 'nothing' };
  }
  // 3. Past the limit and no ticket for this step: open ONE.
  if (s.stuck && !row.stuck_ticket_ref) {
    let businessName = null;
    try { businessName = deps.businessNames ? (await deps.businessNames([row.tenant_id])).get(String(row.tenant_id).toLowerCase()) || null : null; } catch { businessName = null; }
    const portal = deps.env?.PORTAL_BASE_URL ? String(deps.env.PORTAL_BASE_URL).replace(/\/+$/, '') : null;
    // The owner reads the ticket: its time is on the business's own clock (never throws; null = the last-resort clock).
    let timeZone = null;
    try { timeZone = deps.businessZone ? await deps.businessZone(row.tenant_id) : null; } catch { timeZone = null; }
    const ticket = stuckTicket(row, step, { sinceMs: ms(s.since), now: t, businessName, timeZone, adminUrl: portal ? `${portal}/app/admin/mailboxes-waiting` : null });
    const opened = await tickets.open({ tenantId: String(row.tenant_id), ...ticket });
    if (!opened?.ok || !opened.id) {
      // Nothing false is stored: the card says "We are telling our team now" and the next pass tries again.
      warn(`${TAG} ${row.domain}: the support ticket could not be opened (${opened?.error || 'no answer'}); tried again on the next pass`);
      return { did: 'open_failed' };
    }
    await store.setTicket(row.cold_sender_domain_id, { ref: String(opened.id), step });
    log(`${TAG} ${row.domain}: stuck at step ${step}; opened ticket ${opened.id}`);
    return { did: 'opened', id: String(opened.id) };
  }
  return { did: 'nothing' };
}

export const RETRY_EVERY_MS = 60 * 1000;
const lastRetry = new Map(); // tenant -> ms (one press a minute per business, per instance)

/**
 * The carry-on for ONE business: the card's "Check again now" / "Try again
 * now" and staff's "Done, check now". The same two guards as the timer
 * (neverBuy, onlyThisRow), so it can never buy. A business with no row, a
 * finished one or a stopped one: "Nothing to retry."
 * @param {{ tenantId, deps, tickets?, now?, provision?, limiter?, staff? }} o
 * @returns {{ ok, error?, message, before?, after? }}
 */
export async function runOne({ tenantId, deps, tickets = null, now = Date.now, provision = provisionColdSender, log = console.log, warn = console.warn, limiter = lastRetry, staff = false }) {
  const tenant = String(tenantId || '').toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(tenant)) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const row = await deps.store.findDomain(tenantId);
  if (!row || !CARRY_ON_STATUSES.includes(row.status)) {
    // A finished domain still owes the owner's confirmation click: read it again, nothing else.
    if (row && row.status === 'active') {
      await refreshForwarders(row, deps).catch(() => null);
      return { ok: true, nothing: true, before: 'active', after: 'active', message: 'Nothing to retry.' };
    }
    return { ok: false, error: 'nothing_to_retry', message: 'Nothing to retry.' };
  }
  const t = now();
  const last = limiter.get(tenant) || 0;
  if (!staff && t - last < RETRY_EVERY_MS) {
    return { ok: false, error: 'too_soon', retry_after_s: Math.ceil((RETRY_EVERY_MS - (t - last)) / 1000), message: 'We just checked. Try again in a minute.' };
  }
  limiter.set(tenant, t);
  const r = await carryOnRow(row, { deps, provision, log, warn, now, tickets });
  return { ok: true, before: r.before, after: r.after, advanced: r.after !== r.before, result_ok: r.ok, error: r.ok ? null : r.error, message: r.after !== r.before ? 'It moved on.' : 'Checked just now.' };
}

/**
 * The owner's confirmation click (step 5): for each 'active' row whose reply
 * forwarders are not all confirmed, read them again and, once, 3 days after
 * the mailboxes were made, remind the owner. Never a ticket.
 * @param {{ listRows, deps, tickets, now }} o   listRows -> active rows to look at (SQL: listUnconfirmedRows)
 */
export async function runConfirmations({ listRows, deps, tickets = null, now = Date.now, log = console.log, warn = console.warn }) {
  const out = { rows: 0, confirmed: 0, reminded: 0 };
  let rows;
  try { rows = await listRows(); } catch (err) { warn(`${TAG} could not list the confirmation rows: ${err.message}`); return { ...out, error: err.message }; }
  for (const row of rows || []) {
    if (!row || row.status !== 'active' || !row.reply_to) continue;
    out.rows += 1;
    try {
      const list = await refreshForwarders(row, deps);
      const boxes = (await deps.store.listMailboxes(row.cold_sender_domain_id)) || [];
      const s = stepsOf(row, boxes, list, now());
      if (s?.forwarders_confirmed !== false) { if (s?.forwarders_confirmed === true) out.confirmed += 1; continue; }
      const since = ms(row.active_at);
      if (tickets && !row.owner_reminded_at && Number.isFinite(since) && now() - since >= OWNER_REMINDER_MS && typeof deps.store.setOwnerReminded === 'function') {
        const sent = await tickets.remindOwner({ tenantId: String(row.tenant_id), to: row.reply_to, domain: row.domain, mailboxes: boxes.filter((m) => m.forwarder_id).length });
        if (sent?.ok) { await deps.store.setOwnerReminded(row.cold_sender_domain_id); out.reminded += 1; log(`${TAG} ${row.domain}: reminded the owner about the confirmation click`); }
        else warn(`${TAG} ${row.domain}: the reminder was not sent (${sent?.error || 'no answer'}); tried again on the next pass`);
      }
    } catch (err) {
      warn(`${TAG} ${row.domain}: the confirmation check failed: ${err.message}`);
    }
  }
  return out;
}

/** 'active' rows made in the last 30 days with a reply forwarder not known to be confirmed (migration 177). */
export async function listUnconfirmedRows(pool, sql) {
  try {
    const r = await pool.request().query(`
      SELECT d.* FROM arion.cold_sender_domain d
       WHERE d.status = 'active' AND d.reply_to IS NOT NULL
         AND d.active_at >= DATEADD(day, -30, SYSUTCDATETIME())
         AND EXISTS (SELECT 1 FROM arion.cold_sender_mailbox m
                      WHERE m.cold_sender_domain_id = d.cold_sender_domain_id AND m.forwarder_id IS NOT NULL
                        AND ISNULL(m.forwarder_confirmed, 0) = 0)`);
    return r.recordset;
  } catch (e) {
    if (/Invalid column name/i.test(String(e?.message || ''))) return [];
    throw e;
  }
}

/** The SQL list: the same rule as pickRows. */
export async function listCarryOnRows(pool, sql) {
  const req = pool.request().input('days', sql.Int, WINDOW_DAYS);
  CARRY_ON_STATUSES.forEach((s, i) => req.input(`s${i}`, sql.NVarChar(30), s));
  NEVER_AGES.forEach((s, i) => req.input(`n${i}`, sql.NVarChar(30), s));
  const r = await req.query(`
    SELECT * FROM arion.cold_sender_domain
     WHERE status IN (${CARRY_ON_STATUSES.map((_, i) => `@s${i}`).join(', ')})
       AND (updated_at >= DATEADD(day, -@days, SYSUTCDATETIME()) OR status IN (${NEVER_AGES.map((_, i) => `@n${i}`).join(', ')}))
     ORDER BY created_at DESC`);
  return r.recordset;
}

/**
 * Run `fn` holding the single-instance lock, or skip. The lock is owned by a
 * transaction on its own pooled connection and released when it commits (or
 * the connection drops). Timeout 0: never waits.
 * @returns {Promise<{locked: true}|{locked: false, value: any}>}
 */
export async function withCarryOnLock(pool, sql, fn) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx).input('res', sql.NVarChar(255), COLD_SENDER_CARRY_ON_LOCK).query(`
      DECLARE @lock INT;
      EXEC @lock = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 0;
      SELECT @lock AS lock_result;`);
    if (Number(r.recordset?.[0]?.lock_result) < 0) return { locked: true };
    return { locked: false, value: await fn() };
  } finally {
    await tx.commit().catch(() => tx.rollback().catch(() => {}));
  }
}

/**
 * Start the timer (index.js, at listen; the startAuditSweep pattern). Returns
 * { stop, tick } or null when switched off.
 */
export function startColdSenderCarryOn({ firstMs = FIRST_MS, everyMs = EVERY_MS, env = process.env, log = console, getDeps, getPool, sqlLib, getTickets } = {}) {
  if (/^(1|true|yes)$/i.test(String(env.COLD_SENDER_CARRY_ON_DISABLED || '').trim())) {
    log.warn?.(`${TAG} off: COLD_SENDER_CARRY_ON_DISABLED is set`);
    return null;
  }
  const warned = new Map();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const sql = sqlLib || (await import('mssql')).default;
      const pool = getPool ? await getPool() : await (await import('../db/servicesPool.js')).getServicesPool();
      const deps = getDeps ? await getDeps() : await carryOnDeps(env);
      const tickets = getTickets ? await getTickets() : (await import('./coldSenderTickets.js')).makeColdSenderTickets({ env });
      const got = await withCarryOnLock(pool, sql, async () => {
        const pass = await runColdSenderCarryOn({
          listRows: () => listCarryOnRows(pool, sql), deps, warned, tickets,
          log: (m) => log.log?.(m), warn: (m) => log.warn?.(m),
        });
        await runConfirmations({ listRows: () => listUnconfirmedRows(pool, sql), deps, tickets, log: (m) => log.log?.(m), warn: (m) => log.warn?.(m) });
        return pass;
      });
      if (got.locked) log.log?.(`${TAG} another instance holds the lock; skipped`);
      else if (got.value.rows) log.log?.(`${TAG} pass: ${got.value.rows} row(s), ${got.value.advanced} advanced, ${got.value.waiting} waiting, ${got.value.failed} not ok`);
    } catch (err) {
      log.error?.(`${TAG} pass failed: ${err.message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, firstMs);
  const every = setInterval(tick, everyMs);
  first.unref?.();
  every.unref?.();
  return { stop: () => { clearTimeout(first); clearInterval(every); }, tick };
}

/** provisionColdSender's deps plus the business names for a ticket's title (core.tenants, the platform database). */
export async function carryOnDeps(env = process.env) {
  const deps = await (await import('./coldSender.js')).defaultColdSenderDeps(env);
  try {
    const { default: sql } = await import('mssql');
    const { makeBusinessNames } = await import('./mailboxes/store.js');
    const { getPlatformPool } = await import('../db/platformPool.js');
    deps.businessNames = makeBusinessNames(getPlatformPool, sql);
  } catch { /* names are a nicety: the ticket then says "the business" */ }
  try {
    const { businessTimeZone } = await import('./businessTimeZone.js');
    const { getServicesPool } = await import('../db/servicesPool.js');
    deps.businessZone = async (tenantId) => businessTimeZone(await getServicesPool(), tenantId);
  } catch { /* the zone is a nicety: the ticket then uses the last-resort clock */ }
  return deps;
}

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
// Single instance: the whole pass holds sp_getapplock (Transaction owner,
// timeout 0) on COLD_SENDER_CARRY_ON_LOCK, the same lock pattern as
// lib/audit/runs.js; a second instance (or an overlapping pass) skips. Kill
// switch: COLD_SENDER_CARRY_ON_DISABLED=1.

import { provisionColdSender, cleanMailboxNames, mailboxCountFor } from './coldSender.js';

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
export async function runColdSenderCarryOn({ listRows, deps, provision = provisionColdSender, log = console.log, warn = console.warn, now = Date.now, warned = new Map() }) {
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
    if (!out?.ok) {
      summary.failed += 1;
      if (!WRITES_OWN_ERROR.has(out?.error)) {
        await deps.store.updateDomain(row.cold_sender_domain_id, { lastError: `carry-on: ${out?.error || 'no answer'}: ${out?.message || ''}` })
          .catch((e) => warn(`${TAG} ${domain}: could not write last_error: ${e.message}`));
      }
    } else if (after !== before) summary.advanced += 1;
    else summary.waiting += 1;
    summary.results.push({ domain, before, after, ok: !!out?.ok, error: out?.ok ? null : (out?.error || null) });
  }
  return summary;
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
export function startColdSenderCarryOn({ firstMs = FIRST_MS, everyMs = EVERY_MS, env = process.env, log = console, getDeps, getPool, sqlLib } = {}) {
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
      const deps = getDeps ? await getDeps() : await (await import('./coldSender.js')).defaultColdSenderDeps();
      const got = await withCarryOnLock(pool, sql, () => runColdSenderCarryOn({
        listRows: () => listCarryOnRows(pool, sql), deps, warned,
        log: (m) => log.log?.(m), warn: (m) => log.warn?.(m),
      }));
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

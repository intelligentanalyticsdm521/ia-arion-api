// lib/coldSenderSteps.js — where a cold sending domain's setup REALLY is: five
// steps, each done / being worked on / waiting / a problem, who it waits on and
// since when (Brandon 17 Nov 2026: the card said "Success! ... up to 48 hours"
// for 15 days while nobody was working on it; scope
// SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17 section 5, approved mockup
// walks/MOCKUP_COLD_SENDER_CARD_2026-11-17.html).
//
//   1 domain     Sending domain registered         (machine, 2 h)
//   2 records    Email records set                 (machine, 2 h)
//   3 email      Email turned on for the domain    (our team, 1 business day)
//   4 mailboxes  Sending mailboxes made            (machine, 2 h; waits on the
//                owner while an automatic setup's mailbox names are not
//                confirmed: Brandon's caveat, "keep it as the select the mailbox
//                names")
//   5 replies    Replies forwarded to the owner    (the owner's click: never a
//                ticket, one reminder after 3 days)
//
// PURE: no clock, no database, no network. The Portal writes the words
// (src/lib/sendingDomain.ts); this file says only what is true.

import { mailboxCountFor, mailboxLocalParts, cleanMailboxNames, splitName } from './coldSender.js';

export const STEP_KEYS = Object.freeze(['domain', 'records', 'email', 'mailboxes', 'replies']);
export const MACHINE_LIMIT_MS = 2 * 60 * 60 * 1000;      // steps 1, 2, 4
export const TEAM_LIMIT_BUSINESS_HOURS = 24;              // step 3: one business day, weekends skipped
export const OWNER_REMINDER_MS = 3 * 24 * 60 * 60 * 1000; // step 5: one reminder, never a ticket
export const STOP_AFTER_TICKET_MS = 14 * 24 * 60 * 60 * 1000;

const H = 60 * 60 * 1000;
const ms = (v) => (v instanceof Date ? v.getTime() : (typeof v === 'number' ? v : (v == null || v === '' ? NaN : Date.parse(v))));
const iso = (v) => { const t = ms(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

/**
 * `hours` business hours after `fromMs`: Saturday and Sunday (UTC) do not
 * count. One business day = 24 of them: Friday 3 PM -> Monday 3 PM. PURE.
 */
export function addBusinessHours(fromMs, hours = TEAM_LIMIT_BUSINESS_HOURS) {
  let t = Number(fromMs);
  if (!Number.isFinite(t)) return NaN;
  let left = hours * H;
  const weekend = (x) => { const d = new Date(x).getUTCDay(); return d === 0 || d === 6; };
  const nextMidnight = (x) => { const d = new Date(x); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };
  while (left > 0) {
    if (weekend(t)) { t = nextMidnight(t); continue; }
    const room = nextMidnight(t) - t;
    if (left <= room) { t += left; left = 0; } else { t = nextMidnight(t); left -= room; }
  }
  return t;
}

/** When step `n` (1-5) that started at `sinceMs` counts as stuck; null = never (the owner's steps). PURE. */
export function limitAt(n, sinceMs) {
  if (!Number.isFinite(sinceMs)) return null;
  if (n === 3) return addBusinessHours(sinceMs);
  if (n === 1 || n === 2 || n === 4) return sinceMs + MACHINE_LIMIT_MS;
  return null;
}

/** The mailbox names the row will be made with: the owner's saved ones, else the suggestions from the owner's name. PURE. */
export function plannedLocalParts(row) {
  const count = mailboxCountFor(row?.plan_key) || 0;
  let saved = null;
  try { saved = row?.mailbox_names ? cleanMailboxNames(JSON.parse(row.mailbox_names), count) : null; } catch { saved = null; }
  if (saved) return saved;
  const n = splitName(row?.owner_name);
  return mailboxLocalParts(count, { firstName: n.first, lastName: n.last });
}

/** An automatic setup (Leads bought) whose owner has not confirmed the mailbox names yet. PURE. */
export function namesPending(row) {
  return !!row && !!row.auto_setup && !row.names_confirmed_at;
}

/** The step (1-5) the row is on; 0 when it has not started, 6 when everything is done. PURE. */
export function currentStep(row, { forwardersConfirmed = null } = {}) {
  if (!row) return 0;
  switch (row.status) {
    case 'payment_pending': return 1;
    case 'purchased': return 2;
    case 'dns_set':
    case 'needs_mail_order': return row.mail_order_id ? 4 : 3;
    case 'active': return forwardersConfirmed === false ? 5 : 6;
    case 'failed': {
      const s = Number(row.stuck_ticket_step);
      if (s >= 1 && s <= 5) return s;
      if (row.mail_order_id || row.mail_on_at) return 4;
      if (row.dns_set_at) return 3;
      if (row.registered_at) return 2;
      return 1;
    }
    default: return 0;
  }
}

/**
 * The five steps for one row.
 * @param {object} row         arion.cold_sender_domain
 * @param {Array}  mailboxes   its arion.cold_sender_mailbox rows ({ address, forwarder_id, forwarder_confirmed })
 * @param {Array|null} forwarders  Hostinger's forwarders for the mail order ({ mailbox: { address }, destination,
 *                             is_confirmed }) when just read; null = use what the mailbox rows keep
 * @param {number} now         ms
 * @returns {{ current, state, stuck, stopped, names_pending, steps, last_checked_at, ticket, ticket_pending, limit_at, since }}
 *   state: setting_up | retrying | waiting_team | stuck | waiting_names | waiting_owner | ready | stopped
 */
export function stepsOf(row, mailboxes = [], forwarders = null, now = Date.now()) {
  if (!row) return null;
  const boxes = Array.isArray(mailboxes) ? mailboxes : [];
  const planned = plannedLocalParts(row).map((l) => `${l}@${row.domain}`);
  const total = planned.length || boxes.length;
  const madeSet = new Set(boxes.map((m) => String(m.address || '').toLowerCase()));

  // Step 5: the owner's confirmation click, one per mailbox with a forwarder to their inbox.
  const replyTo = String(row.reply_to || '').trim().toLowerCase() || null;
  const fwByAddress = new Map();
  if (Array.isArray(forwarders) && replyTo) {
    for (const f of forwarders) {
      if (String(f?.destination || '').toLowerCase() !== replyTo) continue;
      fwByAddress.set(String(f?.mailbox?.address || '').toLowerCase(), f.is_confirmed === true);
    }
  }
  const withForwarder = boxes.filter((m) => m.forwarder_id);
  let confirmed = 0;
  let owed = 0;
  for (const m of withForwarder) {
    const a = String(m.address || '').toLowerCase();
    const v = fwByAddress.has(a) ? fwByAddress.get(a) : (m.forwarder_confirmed == null ? null : !!m.forwarder_confirmed);
    if (v === true) confirmed += 1; else if (v === false) owed += 1;
  }
  const expected = withForwarder.length;
  // false = at least one click is still owed; true = all clicked; null = cannot say (nothing to confirm, or not read).
  const forwardersConfirmed = !replyTo || expected === 0 ? null : (confirmed >= expected ? true : (owed > 0 ? false : null));

  const cur = currentStep(row, { forwardersConfirmed });
  const stopped = row.status === 'failed';
  const since = ms(row.step_since);
  const sinceMs = Number.isFinite(since) ? since : ms(row.updated_at);
  const err = String(row.last_error || '');
  const pending = namesPending(row);
  const lim = stopped ? null : limitAt(cur, sinceMs);
  const ownerStep = cur === 5 || (cur === 4 && pending);
  const stuck = !stopped && !ownerStep && lim != null && now >= lim;

  const done = {
    1: iso(row.registered_at) || (cur > 1 ? iso(row.purchased_at) : null),
    2: iso(row.dns_set_at) || (cur > 2 ? iso(row.purchased_at) : null),
    3: iso(row.mail_on_at),
    4: iso(row.active_at),
    5: null,
  };

  const steps = STEP_KEYS.map((key, i) => {
    const n = i + 1;
    const base = { n, key, state: 'todo', waiting_on: null, since: null, done_at: null };
    if (n === 4) Object.assign(base, { planned: total, made: planned.filter((a) => madeSet.has(a)).length || (cur > 4 ? boxes.length : 0), addresses: planned.map((a) => ({ address: a, made: madeSet.has(a) })) });
    if (n === 5) Object.assign(base, { reply_to: row.reply_to || null, confirmed, total: expected, sent_at: iso(row.confirmation_sent_at) || iso(row.active_at) });
    if (stopped) {
      if (n < cur) return { ...base, state: 'done', done_at: done[n] };
      if (n === cur) return { ...base, state: 'stopped', since: iso(sinceMs) };
      return base;
    }
    if (n < cur || cur === 6) return { ...base, state: 'done', done_at: done[n] };
    if (n > cur) return base;
    // The step it is on now.
    const at = { ...base, since: iso(sinceMs), tries: Math.max(0, Number(row.step_tries) || 0), limit_at: lim != null ? iso(lim) : null };
    if (n === 1) return { ...at, state: stuck ? 'problem' : 'working', waiting_on: 'us' };
    if (n === 2) return { ...at, state: /^DNS:/i.test(err) || stuck ? 'problem' : 'working', waiting_on: 'us', retrying: /^DNS:/i.test(err) };
    if (n === 3) return { ...at, state: stuck ? 'problem' : 'waiting', waiting_on: 'team' };
    if (n === 4) {
      if (pending) return { ...at, state: 'waiting', waiting_on: 'you', limit_at: null };
      const refused = /^Mailbox\s+(\S+):/i.exec(err);
      // 19 Nov 2026: any failed last try (a refused mailbox, or a run that threw) is a problem being retried, never
      // "being made now"; the step-3 wait words ("No mail order ...") are not a step-4 failure.
      const failed = !!refused || (!!err && !/^No mail order/i.test(err));
      return { ...at, state: failed || stuck ? 'problem' : 'working', waiting_on: 'us', retrying: failed, refused: refused ? refused[1].toLowerCase() : null };
    }
    return { ...at, state: 'waiting', waiting_on: 'you', limit_at: null };
  });

  const on = steps[cur - 1] || null;
  let state;
  if (stopped) state = 'stopped';
  else if (cur === 6) state = 'ready';
  else if (cur === 5) state = 'waiting_owner';
  else if (stuck) state = 'stuck';
  else if (cur === 4 && pending) state = 'waiting_names';
  else if (on?.retrying) state = 'retrying';
  else if (cur === 3) state = 'waiting_team';
  else state = 'setting_up';

  const ticketOpen = !!row.stuck_ticket_ref;
  return {
    current: cur >= 1 && cur <= 5 ? cur : null,
    state,
    stuck,
    stopped,
    stopped_at: stopped ? iso(row.updated_at) : null,
    names_pending: pending && !stopped && cur <= 4,
    planned_names: plannedLocalParts(row),
    auto_setup: !!row.auto_setup,
    since: on ? on.since : null,
    limit_at: on && on.limit_at ? on.limit_at : null,
    last_checked_at: iso(row.last_checked_at),
    ticket: ticketOpen ? { id: String(row.stuck_ticket_ref), ref: ticketRef(row.stuck_ticket_ref), opened_at: iso(row.stuck_ticket_at), step: Number(row.stuck_ticket_step) || null } : null,
    // Past the limit and no ticket yet: the card says "We are telling our team now", never "we opened a ticket".
    ticket_pending: stuck && !ticketOpen,
    forwarders_confirmed: forwardersConfirmed,
    steps,
  };
}

/** "7F3A2C1B-…" -> "7F3A2C1B": what the card prints after "#". PURE. */
export function ticketRef(id) {
  return String(id || '').replace(/[^0-9a-z]/gi, '').slice(0, 8).toUpperCase();
}

/** The words for a step in a staff ticket and on the staff queue. PURE. */
export const STEP_WORDS = Object.freeze({
  1: 'Sending domain registered',
  2: 'Email records set',
  3: 'Email turned on for the domain',
  4: 'Sending mailboxes made',
  5: 'Replies forwarded to the owner',
});

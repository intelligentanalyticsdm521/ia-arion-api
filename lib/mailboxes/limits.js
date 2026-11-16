// lib/mailboxes/limits.js - the limits a business mailbox carries, shown on
// screen (PLAN_IDA_WORK_2026-11-10 item 7.7: "Hostinger Starter class (10 GB,
// 1,000 sends/day) with those limits shown").
//
// THE MAIL ORDER'S OWN PLAN WINS. GET /api/mail/v1/orders/{orderId}/plan answers
// the real quotas (mailbox.storage_quota in MB, mailbox.rate_limit_outbound as
// "messages/seconds"), so once an order has been read the screen shows what
// Hostinger will actually enforce. Until then the settings below are shown,
// defaulting to Brandon's decided numbers.
//
// NOTE (read 10 Nov 2026): Hostinger's own help page "Parameters and limits of
// Hostinger Email" (dateModified 2026-11-02) lists Business Starter at 5 GB per
// mailbox and 1,000 messages a day. The decided 10 GB is kept as the default
// until Brandon says which plan IA buys (question in the item's report); the
// order's plan replaces it the moment one is read. PURE.

export const DEFAULT_STORAGE_GB = 10;
export const DEFAULT_SENDS_PER_DAY = 1000;

function n(v) {
  const x = Number(String(v ?? '').trim());
  return Number.isFinite(x) && x > 0 ? x : null;
}

/** "1000/86400" -> 1000 a day; "100/3600" -> 2400 a day. null when unreadable. */
export function perDay(rate) {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(String(rate || ''));
  if (!m) return null;
  const msgs = Number(m[1]);
  const secs = Number(m[2]);
  if (!(msgs > 0 && secs > 0)) return null;
  return Math.floor((msgs * 86400) / secs);
}

/** Limits from a Hostinger mail order plan, or null when it says nothing usable. */
export function limitsFromPlan(plan) {
  const mb = n(plan?.mailbox?.storage_quota);
  const day = perDay(plan?.mailbox?.rate_limit_outbound);
  if (!mb && !day) return null;
  return {
    plan_name: plan?.title || plan?.name || null,
    storage_gb: mb ? Math.round((mb / 1024) * 10) / 10 : null,
    sends_per_day: day,
    max_recipients: n(plan?.mailbox?.max_outbound_recipient_limit),
    max_message_mb: n(plan?.mailbox?.max_outbound_message_size) ? Math.round(Number(plan.mailbox.max_outbound_message_size) / 1e6) : null,
    source: 'hostinger_plan',
  };
}

/** What to show: the order's plan when read, else the settings (MAILBOX_STORAGE_GB, MAILBOX_SENDS_PER_DAY). */
export function mailboxLimits({ plan = null, env = process.env } = {}) {
  const fromPlan = limitsFromPlan(plan);
  const settings = {
    plan_name: 'Starter',
    storage_gb: n(env.MAILBOX_STORAGE_GB) || DEFAULT_STORAGE_GB,
    sends_per_day: n(env.MAILBOX_SENDS_PER_DAY) || DEFAULT_SENDS_PER_DAY,
    max_recipients: null,
    max_message_mb: null,
    source: 'settings',
  };
  if (!fromPlan) return settings;
  return {
    plan_name: fromPlan.plan_name || settings.plan_name,
    storage_gb: fromPlan.storage_gb ?? settings.storage_gb,
    sends_per_day: fromPlan.sends_per_day ?? settings.sends_per_day,
    max_recipients: fromPlan.max_recipients,
    max_message_mb: fromPlan.max_message_mb,
    source: 'hostinger_plan',
  };
}

/**
 * The plain sentence under the mailbox list. PURE.
 * 16 Nov 2026 (MOCKUP_BUSINESS_MAILBOXES question 5, the Recommended answer): the
 * "Need more space? Our IT add-on covers bigger mailboxes" line is dropped: no IT
 * add-on is sold (IT Solutions waits on plan item 8.9; getida.ai pricing v5 does
 * not list it). Only the plan's mailbox size and daily sends are shown.
 */
export function limitsSentence(l) {
  return `Each mailbox holds ${l.storage_gb} GB and sends up to ${Number(l.sends_per_day).toLocaleString('en-US')} emails a day.`;
}

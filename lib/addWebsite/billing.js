/**
 * lib/addWebsite/billing.js - the charge for another website, through OLIVER's add-on purchase (oliver-api
 * routes/addons.js POST /addons/quote and /addons/buy, lib/addonPurchase.js): the add-on item goes on the
 * business's existing subscription, prorated to its billing day (proration_behavior always_invoice), on the
 * card on file (payment_behavior error_if_incomplete: a declined card changes nothing). There is ONE
 * purchase path for add-ons; this file never talks to Stripe itself.
 *
 * The call is the signed-in person's own: their sign-in and the business go with it (Authorization,
 * x-tenant-key, x-actas-mode), so OLIVER's own checks apply (IA staff viewing a client never buy; the
 * platform account never buys). OLIVER decides the price from the same catalog row (price per plan) and
 * refuses when IA's Stripe price differs from it by a cent.
 *
 * FAIL CLOSED: OLIVER unreachable, or any answer that is not a plain yes, is a refusal with a plain sentence
 * and nothing is made. OLIVER's dry run (ADDON_BILLING_MODE is not "apply") answers yes with dry_run: true;
 * that is how dev and the review stack run, and the website is made as if paid (the choice row says
 * billing_ref "dry_run").
 */

export const ADDON_KEY = 'arion_extra_website';
export const BILLING_WORDS = Object.freeze({
  unreachable: "We couldn't reach billing just now, so nothing was charged and nothing was made. Try again in a minute.",
  checkout: 'Your business has no card on file with us yet. Add a plan in Plan & Pricing first, then add the website.',
});

/** The headers of the person's own request that OLIVER needs. PURE. */
export function forwardedHeaders(req) {
  const h = req?.headers || {};
  const out = { 'content-type': 'application/json' };
  if (h.authorization) out.authorization = h.authorization;
  const tenant = req?.tenant?.tenantId || h['x-tenant-key'] || h['x-tenant-id'];
  if (tenant) out['x-tenant-key'] = String(tenant);
  if (h['x-actas-mode']) out['x-actas-mode'] = String(h['x-actas-mode']);
  // The local dev sign-in header (Portal src/lib/devAuth.ts). OLIVER honors it only with DEV_AUTH=1 on a
  // non-production host, so production is unchanged; without it the review stack could not quote (15 Nov 2026).
  if (h['x-dev-tenant']) out['x-dev-tenant'] = String(h['x-dev-tenant']);
  return out;
}

export const billingDeps = {
  fetch: (...a) => fetch(...a),
  base: (env = process.env) => String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, ''),
};

async function call(path, body, req, deps = billingDeps, env = process.env) {
  const base = deps.base(env);
  if (!base) return { ok: false, status: 503, code: 'billing_unreachable', message: BILLING_WORDS.unreachable };
  let res;
  try {
    res = await deps.fetch(`${base}${path}`, { method: 'POST', headers: forwardedHeaders(req), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  } catch {
    return { ok: false, status: 503, code: 'billing_unreachable', message: BILLING_WORDS.unreachable };
  }
  let j = null;
  try { j = await res.json(); } catch { j = null; }
  if (!res.ok) {
    return { ok: false, status: res.status >= 400 && res.status < 600 ? res.status : 502, code: j?.error?.code || 'billing_refused', message: j?.error?.message || BILLING_WORDS.unreachable, quote: j?.quote || null };
  }
  return { ok: true, data: j?.data ?? null };
}

/**
 * OLIVER's quote for one more website. ok + { quote } (quote: price_cents, due_now_cents, monthly_after_cents,
 * proration_date, next_bill_at, where, mode) or a refusal.
 */
export async function quoteExtraWebsite(req, deps = billingDeps, env = process.env) {
  const r = await call('/addons/quote', { key: ADDON_KEY, quantity: 1 }, req, deps, env);
  if (!r.ok) return r;
  const q = r.data?.quote;
  if (!q || !Number.isInteger(q.due_now_cents) || !Number.isInteger(q.monthly_after_cents) || !Number.isInteger(q.proration_date)) {
    return { ok: false, status: 503, code: 'billing_unreadable', message: BILLING_WORDS.unreachable };
  }
  // A business with no subscription would be sent to a Stripe Checkout: Add a website charges the card on file only.
  if (q.where === 'checkout') return { ok: false, status: 409, code: 'no_subscription', message: BILLING_WORDS.checkout };
  return { ok: true, quote: q };
}

/**
 * Buy it: the numbers the person agreed to (from the quote) must be OLIVER's numbers now, or OLIVER refuses
 * with the fresh quote. ok + { dryRun, subscriptionId, quote } or a refusal.
 */
export async function buyExtraWebsite(req, expected, deps = billingDeps, env = process.env) {
  const e = expected && typeof expected === 'object' ? expected : {};
  if (!Number.isInteger(e.proration_date) || !Number.isInteger(e.due_now_cents) || !Number.isInteger(e.monthly_after_cents)) {
    return { ok: false, status: 400, code: 'quote_missing', message: 'The price you agreed to did not come with the order. Go back to Review and checkout and try again.' };
  }
  const r = await call('/addons/buy', { key: ADDON_KEY, quantity: 1, proration_date: e.proration_date, expected: { due_now_cents: e.due_now_cents, monthly_after_cents: e.monthly_after_cents } }, req, deps, env);
  if (!r.ok) return r;
  const d = r.data || {};
  if (d.action === 'checkout') return { ok: false, status: 409, code: 'no_subscription', message: BILLING_WORDS.checkout };
  if (d.action !== 'update_subscription') return { ok: false, status: 502, code: 'billing_unreadable', message: BILLING_WORDS.unreachable };
  return { ok: true, dryRun: d.dry_run === true, subscriptionId: d.subscription_id || null, quote: d.quote || null };
}

export default { quoteExtraWebsite, buyExtraWebsite, forwardedHeaders, ADDON_KEY, BILLING_WORDS };

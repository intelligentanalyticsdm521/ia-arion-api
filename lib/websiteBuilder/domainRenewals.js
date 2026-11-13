/**
 * lib/websiteBuilder/domainRenewals.js — the yearly renewal check for domains
 * bought through IA's Hostinger account (AI website in minutes; Brandon 6 Nov
 * 2026: included on Standard, Pro and Business up to the included price,
 * "checked at purchase AND at each renewal"; otherwise the domain's yearly
 * price + $5 upkeep, one total).
 *
 * Run daily (POST /internal/website-build/domain-renewals, platform internal
 * token). For each domain renewing within RENEWAL_WINDOW_DAYS that has not
 * been checked for this renewal:
 *   - its renew price is read again and the plan rule run again (renewalOffer);
 *   - a client-paid domain whose yearly total changed gets the new total on its
 *     OLIVER subscription (oliver POST /internal/arion-domain-renewal, no
 *     proration, from the next renewal);
 *   - an included domain that is now over the included price (or a plan that
 *     no longer includes it) is marked needs_payment: it cannot be charged
 *     without the client, so it is said on the order for IA to follow up;
 *   - the renewal date moves on a year once it has passed (Hostinger renews
 *     the domain on IA's account).
 * Dev: the vendor price is the stand-in's (lib/hostingerStub.js).
 */

import sql from 'mssql';
import { renewalOffer, settingsFrom } from './domainPlan.js';
import { vendor as defaultVendor } from './domainBuy.js';

export const RENEWAL_WINDOW_DAYS = 30;

/** What to do with one order at its renewal. Pure. */
export function renewalPlan(order, { vendorCents, tier, settings }) {
  const offer = renewalOffer({ tier, vendorYearlyCents: vendorCents, settings });
  const wasIncluded = !!order.included;
  if (!offer.canBuy) return { action: 'ask_us', offer, note: 'The renewal price could not be read; your service provider checks it by hand.' };
  if (offer.included) return { action: wasIncluded ? 'keep' : 'now_included', offer };
  if (wasIncluded) return { action: 'needs_payment', offer, note: `The domain now renews at ${offer.price}, over what the plan includes: the client's payment is needed before it renews.` };
  if (Number(order.client_yearly_cents) !== offer.clientYearlyCents) return { action: 'new_total', offer };
  return { action: 'keep', offer };
}

export const renewalDeps = {
  vendor: defaultVendor,
  updateBilling: async ({ subscriptionId, yearlyCents, domain }, env = process.env) => {
    const base = String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, '');
    const token = String(env.PLATFORM_INTERNAL_TOKEN || '').split(',')[0].trim();
    if (!base || !token) return { ok: false, error: 'OLIVER_API_BASE_URL / PLATFORM_INTERNAL_TOKEN not set' };
    const res = await fetch(`${base}/internal/arion-domain-renewal`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ subscriptionId, yearlyCents, domain }), signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => null);
    return res.ok ? { ok: true, ...(j?.data || {}) } : { ok: false, error: j?.error?.message || `HTTP ${res.status}` };
  },
};

/** The order after its renewal check: who pays, how much, and what IA must look at. Pure. */
export function renewalValues(order, plan, billing = null) {
  const keep = { included: !!order.included, clientYearlyCents: Number(order.client_yearly_cents) || 0, note: null };
  switch (plan.action) {
    case 'new_total':
      return { included: false, clientYearlyCents: plan.offer.clientYearlyCents, note: billing && !billing.ok ? `The new yearly total could not reach the bill: ${billing.error}` : null };
    case 'now_included':
      return { included: true, clientYearlyCents: 0, note: "Now included with the plan: stop the client's yearly domain line in OLIVER." };
    case 'needs_payment':
    case 'ask_us':
      return { ...keep, note: plan.note };
    default:
      return keep;
  }
}

/** The daily check. Returns what it did, per domain. */
export async function runDomainRenewals(pool, { now = new Date(), env = process.env, deps = renewalDeps } = {}) {
  const r = await pool.request()
    .input('until', sql.DateTimeOffset, new Date(now.getTime() + RENEWAL_WINDOW_DAYS * 86400000))
    .query(`SELECT o.*, s.arion_tier FROM arion.site_domain_order o JOIN arion.site s ON s.site_id = o.site_id
            WHERE o.status IN (N'bought', N'set_up') AND o.renews_at IS NOT NULL AND o.renews_at <= @until`);
  const settings = settingsFrom(env);
  const done = [];
  for (const o of r.recordset) {
    const setup = (() => { try { return JSON.parse(o.setup_json || '{}') || {}; } catch { return {}; } })();
    const cycle = new Date(o.renews_at).toISOString().slice(0, 10);
    if (setup.renewal?.cycle === cycle && new Date(o.renews_at) > now) { done.push({ domain: o.domain, action: 'already_checked' }); continue; }
    const price = await deps.vendor.yearlyCents(o.domain, env);
    const plan = renewalPlan(o, { vendorCents: price.cents, tier: o.arion_tier || o.plan_tier, settings });
    let billing = null;
    if (plan.action === 'new_total' && /^sub_/.test(String(o.billing_ref || ''))) {
      billing = await deps.updateBilling({ subscriptionId: o.billing_ref, yearlyCents: plan.offer.clientYearlyCents, domain: o.domain }, env);
    }
    const passed = new Date(o.renews_at) <= now;
    const nextSetup = { ...setup, renewal: { cycle, action: plan.action, checkedAt: now.toISOString(), note: plan.note || null, billing } };
    const next = renewalValues(o, plan, billing);
    await pool.request()
      .input('id', sql.UniqueIdentifier, o.order_id)
      .input('setup', sql.NVarChar(sql.MAX), JSON.stringify(nextSetup))
      .input('client', sql.Int, next.clientYearlyCents)
      .input('inc', sql.Bit, next.included ? 1 : 0)
      .input('vendor', sql.Int, price.cents ?? o.vendor_yearly_cents)
      .input('move', sql.Bit, passed ? 1 : 0)
      .input('err', sql.NVarChar(1000), next.note)
      .query(`UPDATE arion.site_domain_order SET setup_json = @setup, client_yearly_cents = @client, included = @inc,
                vendor_yearly_cents = @vendor, error = @err,
                renews_at = CASE WHEN @move = 1 THEN DATEADD(year, 1, renews_at) ELSE renews_at END,
                updated_at = SYSDATETIMEOFFSET()
              WHERE order_id = @id`);
    done.push({ domain: o.domain, action: plan.action, billing: billing ? !!billing.ok : null });
  }
  return { checked: done.length, results: done };
}

export default { runDomainRenewals, renewalPlan, RENEWAL_WINDOW_DAYS };

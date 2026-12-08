/**
 * The paid line of the sign-up email (8 Dec 2026, Brandon: the email for the
 * free site said "payment received"; a paid sign-up should carry its invoice).
 *
 * paymentReceiptFor(session, { stripe }) -> { amount, receiptLink } | null
 *   - null for a free sign-up (metadata.free_site, a "free_" session id, or
 *     nothing charged): the email then says nothing about payment.
 *   - receiptLink: the hosted invoice (session.invoice, subscription checkouts);
 *     else the receipt_url of the payment intent's charge; else null, and the
 *     whole payment line is left out of the email (the template shows it only
 *     when vars.payment_receipt_link is set).
 * Never throws: a Stripe hiccup must not lose the welcome email.
 */

export function isFreeSignup(session) {
  return String(session?.metadata?.free_site || '') === '1'
    || String(session?.id || '').startsWith('free_');
}

export function formatAmount(cents, currency = 'usd') {
  const n = Number(cents) / 100;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: String(currency || 'usd').toUpperCase() }).format(n);
  } catch {
    return `$${n.toFixed(2)}`;
  }
}

export async function paymentReceiptFor(session, { stripe } = {}) {
  if (!session || isFreeSignup(session)) return null;
  const total = Number(session.amount_total);
  if (!Number.isFinite(total) || total <= 0) return null;
  const amount = formatAmount(total, session.currency);
  let receiptLink = null;
  try {
    const invoiceId = typeof session.invoice === 'string' ? session.invoice : session.invoice?.id;
    if (invoiceId && stripe?.invoices?.retrieve) {
      const inv = await stripe.invoices.retrieve(invoiceId);
      receiptLink = inv?.hosted_invoice_url || null;
    }
    if (!receiptLink) {
      const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
      if (piId && stripe?.paymentIntents?.retrieve) {
        const pi = await stripe.paymentIntents.retrieve(piId, { expand: ['latest_charge'] });
        const charge = pi?.latest_charge;
        receiptLink = (charge && typeof charge === 'object' ? charge.receipt_url : null) || null;
      }
    }
  } catch (err) {
    console.warn('[paymentReceipt] Stripe lookup failed (the payment line is left out):', err?.message || err);
    receiptLink = null;
  }
  return receiptLink ? { amount, receiptLink } : null;
}

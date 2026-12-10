/**
 * Onboarding — Stripe Webhook
 * --------------------------------------------------------------------------
 * Mounted with raw body parser at /onboarding/webhook so the Stripe signature
 * can be verified against the byte-exact request body.
 *
 * Events we care about:
 *
 *   checkout.session.completed     → payment succeeded; create tenant + site,
 *                                    enqueue provisioning job
 *   customer.subscription.deleted  → mark tenant cancelled
 *   customer.subscription.updated  → if status flips inactive, mark site paused;
 *                                    while active, re-sync the site tier columns
 *   invoice.payment_failed         → flag account as past_due
 *   invoice.paid                   → raise arion.site arion_tier / seo_addon_tier
 *                                    from the subscription's line items
 *                                    (lib/purchaseTierSync.js)
 *
 * The handler is intentionally idempotent — duplicate events should be
 * harmless. We use the Stripe event ID as a dedupe key on the platform_event
 * table.
 */

import { Router } from 'express';
import express from 'express';
import sql from 'mssql';
import crypto from 'node:crypto';
import { verifyWebhook, getStripeClient } from '../../lib/stripe.js';
import { paymentReceiptFor } from '../../lib/paymentReceipt.js';
import { getServicesPool } from '../../db/servicesPool.js';
import { createProvisionCode } from '../../lib/provisionCodes.js';
import { firePlatformEvent } from '../../lib/platformEvents.js';
import { sendEmail } from '../../lib/email.js';
import { paymentFailedEmail } from '../../lib/emailTemplates.js';
import { sendOnboardingWelcomeEmail, paymentWelcome } from '../../lib/welcomeEmail.js';
import { upsertTenantInvitation } from '../../lib/tenantInvitations.js';
import { getPlan } from '../../lib/pricing.js';
import { getPlatformPool } from '../../db/platformPool.js';
import { businessBrandKey, parseBrandKey } from '../../lib/brand.js';
import { resolveTenantForBuyer, enableServiceForTenant } from '../../lib/coreTenants.js';
import { seedDefaultTasksForTenant } from '../../lib/walkthroughClient.js';
import { syncSiteTiersFromPurchase, syncTenantBySubscription, followSeoTierFromSubscription, seoAddonTierFromMetadata, baseTierFromMetadata } from '../../lib/purchaseTierSync.js';
import { isArionSignup, arionMeta } from '../../lib/arionSignup.js';

const router = Router();

// IMPORTANT: this route uses raw body parser, NOT express.json()
router.post('/', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  if (!sig) return res.status(400).send('missing signature');

  let event;
  try {
    // 2026-06-27 (O-09) pass STRIPE_WEBHOOK_SECRET_OLD as secondary so rotation doesn't drop in-flight events
    event = verifyWebhook(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET_OLD);
  } catch (err) {
    console.error('[webhook] signature verification failed:', err.message);
    return res.status(400).send('invalid signature');
  }

  // Dedupe by event ID — short-circuit if we've already processed
  try {
    const pool = await getServicesPool();
    const seen = await pool.request()
      .input('eventId', sql.NVarChar(200), event.id)
      .query(`SELECT TOP 1 1 AS hit FROM arion.stripe_webhook_log WHERE event_id = @eventId`);
    if (seen.recordset.length > 0) {
      return res.json({ received: true, deduped: true });
    }

    await pool.request()
      .input('eventId', sql.NVarChar(200), event.id)
      .input('eventType', sql.NVarChar(100), event.type)
      .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(event).slice(0, 200_000))
      .query(`
        INSERT INTO arion.stripe_webhook_log (event_id, event_type, payload, received_at)
        VALUES (@eventId, @eventType, @payload, SYSDATETIMEOFFSET())
      `);

    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutCompleted(pool, event.data.object);
        break;
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(pool, event.data.object);
        break;
      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(pool, event.data.object);
        break;
      case 'invoice.payment_failed':
        await handlePaymentFailed(pool, event.data.object);
        break;
      case 'invoice.paid':
        await handleInvoicePaid(pool, event.data.object);
        break;
      default:
        // Acknowledge but ignore — Stripe sends many event types we don't act on.
        break;
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('[webhook] handler error:', err);
    // Return 500 so Stripe retries
    return res.status(500).send('webhook handler error');
  }
});

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * checkout.session.completed — create tenant + site + provisioning job.
 *
 * The session metadata carries everything we need to start provisioning:
 *   plan, billing_cycle, domain_mode, domain_name
 *
 * We do NOT have the questionnaire answers yet — those come in /onboarding/submit
 * after Stripe redirects back to the portal. So this handler only sets up
 * the tenant shell; provisioning kicks off when the questionnaire is submitted.
 */
export async function handleCheckoutCompleted(pool, session) {
  let meta = session.metadata || {};
  const customerEmail = session.customer_details?.email || session.customer_email;
  if (!customerEmail) {
    console.warn('[webhook] checkout.completed without email — cannot create tenant');
    return;
  }

  // OLIVER / SPARK self-serve = GUEST checkout. There is no Entra account or
  // core.tenants row yet (created via the provisioning proc on first sign-in).
  // Record a durable, schema-safe paid intent in core.signup_intent and stop.
  // ARION keeps its existing arion.* website-build path below, unchanged.
  const product = String(meta.product || 'arion').toLowerCase();
  if (product === 'oliver' || product === 'spark') {
    try {
      const pp = await getPlatformPool();
      await pp.request()
        .input('sid', sql.NVarChar(200), session.id)
        .input('email', sql.NVarChar(320), customerEmail)
        .input('product', sql.NVarChar(20), product)
        .input('plan', sql.NVarChar(40), meta.plan || meta.volume || 'standard')
        .input('billing', sql.NVarChar(20), meta.billing_cycle || 'monthly')
        .input('cust', sql.NVarChar(100), session.customer || null)
        .input('sub', sql.NVarChar(100), session.subscription || null)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM core.signup_intent WHERE stripe_session_id=@sid)
          INSERT INTO core.signup_intent
            (stripe_session_id, email, product, [plan], billing_cycle,
             stripe_customer_id, stripe_subscription_id, status)
          VALUES (@sid, @email, @product, @plan, @billing, @cust, @sub, 'paid')
        `);
      console.log(`[webhook] ${product} signup intent recorded → session=${session.id} email=${customerEmail}`);
    } catch (err) {
      console.error('[webhook] signup_intent upsert failed:', err.message);
      throw err; // let Stripe retry — we must not lose a paid signup
    }
    return;
  }

  // ONLY an ARION signup sets up a website (6 Nov 2026): ARION named as the
  // product, the signup product, or in the cart (lib/arionSignup.js). A
  // checkout without ARION (an OLIVER, SPARK or STELLA cart, an add-on or
  // usage purchase, the shop, a donation, an invoice) is not ours.
  if (!isArionSignup(meta)) {
    console.log(`[webhook] checkout ${session.id} is not an ARION signup (product=${meta.product || meta.signup_product || '-'} cart=${meta.cart_products || '-'}); ignored`);
    return { ignored: true };
  }
  meta = arionMeta(meta);
  // Brand by host, part 2: oliver-api names the Portal address's brand for IDA only.
  const signupBrand = parseBrandKey(meta.signup_brand) ?? 'ia';

  // Idempotency: if we already created a tenant for this checkout session, skip.
  const existing = await pool.request()
    .input('sessionId', sql.NVarChar(200), session.id)
    .query(`SELECT TOP 1 tenant_id FROM arion.signup_session WHERE stripe_session_id = @sessionId`);

  let tenantId;
  let siteId;
  if (existing.recordset.length > 0) {
    tenantId = existing.recordset[0].tenant_id;
    // Look up siteId
    const siteRow = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 site_id FROM arion.site WHERE tenant_id = @tenantId ORDER BY created_at DESC`);
    siteId = siteRow.recordset[0]?.site_id;
    // Replayed event: the rows exist, but the tier sync may have failed the
    // first time (Stripe fetch). Re-run it — raise-only, so idempotent.
    await syncSiteTiersFromPurchase(pool, { tenantId, siteId: siteId || null, metadata: meta, subscriptionId: session.subscription || null, source: 'checkout.completed(replay)' });
  } else {
    // STRUCTURAL ORPHAN FIX (2026-06-20, multi-agent diagnosis):
    // Previously this branch did `tenantId = crypto.randomUUID()` blind and
    // inserted that GUID into arion.tenant — never linking it to
    // core.tenants in the platform DB. When the buyer later signed into the
    // Portal, oliver-api `/signup/complete` would mint a DIFFERENT
    // tenant_id via core.sp_create_tenant. Result: tenantResolution
    // middleware would resolve req.tenant.tenantId from core.tenants, but
    // arion.site.tenant_id pointed at the original (orphaned) GUID, so
    // `GET /arion/sites` returned 0 rows. The dashboard showed "no site
    // connected" forever.
    //
    // Fix: look up an existing core.tenants row by buyer email FIRST. If
    // one exists, use THAT tenant_id (existing buyer of any IA product —
    // e.g. an OLIVER customer who later buys ARION). If not, mint a fresh
    // GUID AND seed a minimal core.tenants row with the same GUID so any
    // future Portal sign-in / oliver-api intent resolves to the same
    // tenant. Either way, arion.* and core.tenants share one tenant_id
    // from the moment of payment.
    const { tenantId: resolvedTenantId, source } = await resolveTenantForBuyer({
      email: customerEmail,
      // No business name at Stripe checkout time — fall back to email; the
      // questionnaire (or oliver-api /signup/complete) will overwrite
      // core.tenants.name/full_name with the real business name later.
      name: session.customer_details?.name || customerEmail,
      tier: meta.plan || 'starter',
      product: 'arion',
      billingCycle: meta.billing_cycle || 'monthly',
      stripeCustomerId: session.customer || null,
      stripeSubscriptionId: session.subscription || null,
      signupBrand,
      // The business the checkout was made for, when our server named it (S3).
      tenantId: meta.tenant_id || null,
    });
    tenantId = resolvedTenantId;
    siteId = crypto.randomUUID();
    console.log(`[webhook] core.tenants ${source === 'existing' ? 'reused' : 'seeded'} → tenant=${tenantId} email=${customerEmail}`);

    // Create tenant + site rows
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('email', sql.NVarChar(320), customerEmail)
      .input('plan', sql.NVarChar(40), meta.plan || 'starter')
      .input('billingCycle', sql.NVarChar(20), meta.billing_cycle || 'monthly')
      .input('stripeCustomerId', sql.NVarChar(200), session.customer || '')
      .input('stripeSubscriptionId', sql.NVarChar(200), session.subscription || '')
      .query(`
        IF NOT EXISTS (SELECT 1 FROM arion.tenant WHERE tenant_id = @tenantId)
        INSERT INTO arion.tenant
          (tenant_id, primary_email, [plan], billing_cycle, stripe_customer_id, stripe_subscription_id, status, created_at)
        VALUES
          (@tenantId, @email, @plan, @billingCycle, @stripeCustomerId, @stripeSubscriptionId, 'pending_onboarding', SYSDATETIMEOFFSET())
      `);

    // Tier columns (2026-08-21): arion_tier = the BASE plan (lite/standard/
    // pro/business); seo_addon_tier + the legacy `tier` column = the SEO
    // add-on ladder, NULL when none was bought. Metadata is read here; the
    // subscription's line items ('ARION - <Tier>' / 'ARION SEO - <Tier>') are
    // applied by the sync right after the insert. Before this the BASE key
    // landed in `tier` and arion_tier kept its 'lite' default on every
    // self-serve row, so requireArionTier resolved every buyer as Lite and
    // requireSeoAddon 403'd paying SEO customers.
    const seoTierFromMeta = seoAddonTierFromMetadata(meta);
    const baseTierFromMeta = baseTierFromMetadata(meta);
    await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('domain', sql.NVarChar(253), meta.domain_name || '')
      .input('domainMode', sql.NVarChar(20), meta.domain_mode || 'byod')
      .input('tier', sql.NVarChar(40), seoTierFromMeta)
      .input('seoAddonTier', sql.NVarChar(20), seoTierFromMeta)
      .input('arionTier', sql.NVarChar(20), baseTierFromMeta || 'lite')
      .query(`
        INSERT INTO arion.site
          (site_id, tenant_id, domain, domain_mode, tier, seo_addon_tier, arion_tier, provisioning_state, publish_mode, created_at)
        VALUES
          (@siteId, @tenantId, @domain, @domainMode, @tier, @seoAddonTier, @arionTier, 'awaiting_questionnaire', N'static', SYSDATETIMEOFFSET())
      `);

    // Line-item derivation — the only tier source for carts built by
    // oliver-api /signup/checkout-cart (no per-product metadata). Best-effort:
    // it never throws, so a Stripe hiccup cannot make Stripe retry the event
    // and duplicate the un-guarded insert above.
    await syncSiteTiersFromPurchase(pool, { tenantId, siteId, metadata: meta, subscriptionId: session.subscription || null, source: 'checkout.completed' });

    // Enable the ARION service so the buyer can actually USE ARION after login.
    // requireArionAccess 403s every arion-api call unless core.tenant_services
    // (arion, is_enabled=1) exists — the founder path does this; self-serve must
    // too. Non-fatal: a failure here must NOT throw (Stripe would retry the whole
    // event and the un-guarded arion.site insert above would duplicate). Logged
    // loudly; submit.js re-runs this idempotently before the activation email.
    try {
      // The row carries the purchased base tier (8 Dec 2026): an ARION Free sign-up has no
      // subscription to stamp it later, and a row with no tier reads as "tier not known",
      // which opened every plan-gated page to a Free business. Free is 'manual' (no
      // subscription behind it), so the entitlement sync never switches it off.
      const svc = await enableServiceForTenant(tenantId, 'arion', {
        tier: baseTierFromMeta,
        free: String(meta.free_site || '') === '1',
      });
      console.log(`[webhook] ARION service enable for tenant=${tenantId}: ${svc.reason}${svc.tierStamped ? ` (tier ${baseTierFromMeta})` : ''}`);
    } catch (svcErr) {
      console.error('[webhook] enableServiceForTenant(arion) failed (buyer may 403 until submit.js re-enables):', svcErr?.message || svcErr);
    }

    // Track signup session for resumption (client lands on /onboarding?session_id=)
    await pool.request()
      .input('sessionId', sql.NVarChar(200), session.id)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('email', sql.NVarChar(320), customerEmail)
      .query(`
        INSERT INTO arion.signup_session
          (stripe_session_id, tenant_id, site_id, email, created_at)
        VALUES
          (@sessionId, @tenantId, @siteId, @email, SYSDATETIMEOFFSET())
      `);

    // Pre-issue a provisioning code so the Playwright worker has it ready when
    // the questionnaire submits and provisioning kicks off.
    await createProvisionCode(pool, {
      tenantId,
      siteId,
      createdBy: 'stripe_webhook',
      ttlDays: 14,
    });

    await firePlatformEvent(pool, {
      tenantId,
      eventType: 'arion.tenant.signed_up',
      eventRefId: tenantId,
      payload: { plan: meta.plan, billing_cycle: meta.billing_cycle, email: customerEmail },
    });

    // ── Walkthrough framework seed (Batch 16, 2026-06-21) ──
    // Fire LUMEN-API's seedDefaultTasks via the internal service-token
    // endpoint. ARION self-serve = single product purchase, so we seed only
    // the ARION task subset. Idempotent on the LUMEN side. Wrapped in
    // try/catch so a LUMEN failure NEVER fails the webhook (Stripe would
    // retry the whole event otherwise, double-charging the buyer's tenant
    // table inserts).
    try {
      await seedDefaultTasksForTenant({
        tenantId,
        products: ['arion'],
        tier: meta.plan || 'starter',
        triggeredBy: 'arion_stripe_webhook',
      });
    } catch (seedErr) {
      console.warn('[webhook] walkthrough seed failed (non-blocking):', seedErr?.message || seedErr);
    }

    // Welcome email — self-onboard variant. Routes through LUMEN-API's
    // templated email pipeline (template_key=welcome_email_self_onboard).
    // SPARK owns the body copy + merge-tag resolution. Fire-and-forget so a
    // LUMEN outage NEVER fails the Stripe webhook (Stripe would otherwise
    // retry and double-create tenant rows).
    //
    // No CIAM activation token here — that lives in the post-provisioning
    // "your site is ready" email. The self-onboard welcome's CTA is the
    // questionnaire link (onboarding_link).
    const planMeta = getPlan(meta.plan || 'starter');
    const firstName = parseFirstName(session.customer_details?.name || '');
    // Sign-in first (Brandon, production walk 6 Nov 2026: "That should be like
    // the first step, like verify your account setup ... or after payment is
    // recieved" / "we already have the name and the email then all we need is
    // to send a verification email"). The owner's invitation is made now, not
    // when the website is ready, and this email carries the sign-in link
    // (Microsoft's sign-up: a code to the email, then a password) next to the
    // link back into the website setup.
    try {
      await upsertTenantInvitation(await getPlatformPool(), { tenantId, email: customerEmail, roleKey: 'owner' });
    } catch (invErr) {
      console.error('[webhook] owner invitation at payment failed (the ready step makes it again):', invErr?.message || invErr);
    }
    // A paid sign-up carries its invoice; a free one says nothing about payment (8 Dec 2026).
    const payment = await paymentReceiptFor(session, { stripe: getStripeClient() });
    const welcome = paymentWelcome({ email: customerEmail, tenantId, sessionId: session.id, planName: planMeta?.name || 'ARION', billingCycle: meta.billing_cycle || 'monthly', brandKey: signupBrand, payment });
    sendOnboardingWelcomeEmail({
      toEmail: customerEmail,
      firstName,
      brandName: planMeta?.name || '',
      tenantId,
      setupToken: null,
      path: 'self_onboard',
      productList: ['arion'],
      onboardingLink: welcome.onboardingLink,
      extraContext: welcome.extraContext,
      brandKey: signupBrand,
    }).then((r) => {
      if (!r.ok) console.warn('[webhook] self-onboard welcome email failed:', r.error);
    }).catch((err) => console.warn('[webhook] self-onboard welcome email threw:', err.message));
  }

  console.log(`[webhook] checkout.completed → tenant=${tenantId} site=${siteId}`);
}

function parseFirstName(fullName) {
  if (!fullName) return '';
  return String(fullName).split(/\s+/)[0] || '';
}

async function handleSubscriptionDeleted(pool, sub) {
  const r = await pool.request()
    .input('subId', sql.NVarChar(200), sub.id)
    .query(`
      UPDATE arion.tenant SET status = 'cancelled', updated_at = SYSDATETIMEOFFSET()
      OUTPUT inserted.tenant_id, inserted.primary_email
      WHERE stripe_subscription_id = @subId
    `);
  const row = r.recordset[0];
  // The SEO add-on ended with it: the tier is cleared and the checks go off
  // (a hand pause stays). Best effort, never throws.
  await followSeoTierFromSubscription(pool, { subscriptionId: sub.id, ended: true, source: 'subscription.deleted' });
  await mirrorCancellationToLumen(row?.tenant_id, row?.primary_email);
}

async function handleSubscriptionUpdated(pool, sub) {
  // Active subscription changed — an in-app upgrade (oliver-api /billing/
  // change swaps the line items) or a renewal: re-derive the site tier
  // columns from the current line items. Raise-only + best-effort; returns
  // without a Stripe call when no arion.tenant owns the subscription.
  if (['active', 'trialing'].includes(sub.status)) {
    await syncTenantBySubscription(pool, { subscriptionId: sub.id, source: 'subscription.updated' });
    // The SEO tier follows the subscription down too (the base plan stays
    // raise only): a lower SEO line lowers it, no SEO line left drops it.
    await followSeoTierFromSubscription(pool, { subscriptionId: sub.id, source: 'subscription.updated' });
    return;
  }
  // Ended for good: the SEO add-on goes with it. past_due is the retry window.
  if (['canceled', 'unpaid', 'incomplete_expired'].includes(sub.status)) {
    await followSeoTierFromSubscription(pool, { subscriptionId: sub.id, ended: true, source: `subscription.updated(${sub.status})` });
  }
  // Inactive transitions below; other statuses are ignored.
  if (['canceled', 'unpaid', 'incomplete_expired', 'past_due'].includes(sub.status)) {
    const r = await pool.request()
      .input('subId', sql.NVarChar(200), sub.id)
      .input('status', sql.NVarChar(40), sub.status)
      .query(`
        UPDATE arion.tenant SET status = @status, updated_at = SYSDATETIMEOFFSET()
        OUTPUT inserted.tenant_id, inserted.primary_email
        WHERE stripe_subscription_id = @subId
      `);
    // Only mirror to LUMEN when the transition is a real cancellation
    // (past_due + unpaid are recoverable — leaving SPARK CRM pill neutral).
    // Note Stripe uses 'canceled' (one L); lumen.contact.subscription_status
    // uses 'cancelled' (two L) per migration 048 CHECK — normalize here.
    if (sub.status === 'canceled') {
      const row = r.recordset[0];
      await mirrorCancellationToLumen(row?.tenant_id, row?.primary_email);
    }
  }
}

// #255-B (2026-07-03) — Mirror a Stripe subscription cancellation to the
// LUMEN CRM so the SPARK Contacts page shows the correct cancelled-sub
// pill and lumen.contact.lifecycle_stage advances to past_customer.
//
// Flag-gated on LUMEN_INTERNAL_TOKEN because the target endpoints
// (LUMEN /api/v1/contacts/subscription-status + /api/v1/lifecycle/apply-event)
// require service-to-service auth. Same pattern as
// arion-api/lib/walkthroughClient.js — set the shared token on both apps'
// KV refs and this helper starts firing. Until then it no-ops with a warn
// so a webhook is never blocked on a missing token.
//
// CONTRACT: NEVER throws. Best-effort. Failure logs, webhook stays 200 so
// Stripe doesn't retry the whole handler forever.
async function mirrorCancellationToLumen(tenantId, email) {
  try {
    if (!tenantId || !email) return;
    const base = (process.env.LUMEN_API_BASE_URL || '').replace(/\/+$/, '');
    const token = process.env.LUMEN_INTERNAL_TOKEN || '';
    if (!base || !token) {
      console.warn(`[#255-B] LUMEN_API_BASE_URL or LUMEN_INTERNAL_TOKEN not set — skipping cancel mirror for tenant=${tenantId}`);
      return;
    }
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'x-tenant-id': String(tenantId),
    };
    // 1) Flip lumen.contact.subscription_status → 'cancelled' for the matching
    //    contact keyed off tenant + email. LUMEN endpoint at
    //    LUMEN-API/src/routes/contacts.js:384.
    const r1 = await fetch(`${base}/api/v1/contacts/subscription-status`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, status: 'cancelled' }),
    });
    if (!r1.ok) {
      console.warn(`[#255-B] contacts/subscription-status returned ${r1.status} for tenant=${tenantId}`);
      return;
    }
    // 2) Advance lifecycle_stage → past_customer via the lifecycle event
    //    transition. LUMEN endpoint at LUMEN-API/src/routes/lifecycle.js:123.
    //    Requires the contact_id we just touched — LUMEN returns it in the
    //    subscription-status body per the endpoint contract.
    const body = await r1.json().catch(() => ({}));
    const contactId = body?.data?.contact_id || body?.contact_id;
    if (contactId) {
      await fetch(`${base}/api/v1/lifecycle/apply-event`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ contact_id: contactId, event_kind: 'all_subs_cancelled' }),
      }).catch(() => { /* best-effort */ });
    }
  } catch (err) {
    console.warn(`[#255-B] mirrorCancellationToLumen soft-failure:`, err?.message || err);
  }
}

// invoice.paid — first invoice or renewal: make sure the site tier columns
// reflect the subscription's current line items. Covers a checkout.completed
// whose Stripe fetch failed and in-app SEO add-on purchases. No-op (one DB
// lookup, no Stripe call) for subscriptions that own no arion.tenant.
async function handleInvoicePaid(pool, invoice) {
  const subId = typeof invoice.subscription === 'object' ? invoice.subscription?.id : invoice.subscription;
  if (!subId) return;
  await syncTenantBySubscription(pool, { subscriptionId: subId, source: 'invoice.paid' });
}

async function handlePaymentFailed(pool, invoice) {
  if (!invoice.subscription) return;

  // Mark tenant past_due + look up email for the dunning notice
  const r = await pool.request()
    .input('subId', sql.NVarChar(200), invoice.subscription)
    .query(`
      UPDATE arion.tenant
      SET status = 'past_due', updated_at = SYSDATETIMEOFFSET()
      OUTPUT inserted.primary_email, inserted.tenant_id
      WHERE stripe_subscription_id = @subId
    `);

  const email = r.recordset[0]?.primary_email;
  if (!email) return;

  const amountUsd = invoice.amount_due ? invoice.amount_due / 100 : null;
  const brandKey = await businessBrandKey(() => getPlatformPool(), r.recordset[0]?.tenant_id);
  const tpl = paymentFailedEmail({ firstName: '', amountUsd, updatePaymentUrl: null, brandKey });
  sendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    tag: 'payment_failed',
    metadata: { stripe_subscription_id: invoice.subscription, invoice_id: invoice.id },
  }).catch((err) => console.warn('[webhook] payment-failed email failed:', err.message));
}

export default router;

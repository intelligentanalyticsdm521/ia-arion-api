/**
 * Onboarding "Your site is ready" welcome email.
 * --------------------------------------------------------------------------
 * Sent at the end of /onboarding/submit success. Delivers:
 *   - the customer's WP admin URL + login + temporary password (so they can
 *     log in to their WP site immediately)
 *   - a link to portal.intelligentanalyticsdm.com to activate the IADM
 *     customer portal account via the shared CIAM (Entra External ID)
 *
 * The shared CIAM signup is invoked by URL — we pass the email + a setup
 * token so the portal /welcome route can finish linking the tenant when
 * the user clicks through. The setup token is stored on arion.signup_session
 * (column added in this migration) so the Portal can exchange it via
 * platform-api `/api/v1/onboarding/activate`.
 *
 * --------------------------------------------------------------------------
 * ROUTING (2026-06-24): hardcoded HTML templates were deleted. All welcome
 * emails now route through LUMEN-API's templated email pipeline so SPARK
 * owns the body copy + merge-tag resolution + sending. arion-api supplies:
 *   - the template key (client-onboard vs self-onboard)
 *   - tenant id (for per-tenant template overrides + audit)
 *   - recipient email
 *   - context payload (first name, business name, activation URL, etc.)
 * LUMEN-API resolves the template, renders the body, sends via SPARK, and
 * returns { campaign_id, message_id }.
 *
 * Internal auth: shared-secret `x-internal-token` header. Same pattern as
 * walkthroughClient.js seed call. Env var: LUMEN_EMAIL_INTERNAL_TOKEN
 * (falls back to LUMEN_WALKTHROUGH_SEED_TOKEN for bootstrap so the rollout
 * can ship before a separate KV secret is provisioned).
 *
 * On LUMEN-API failure we surface the error to the caller (no silent
 * Postmark fallback — Postmark has been removed from this path entirely).
 */

import { webcrypto as crypto } from 'node:crypto';
import { resolveAgencyTenantId } from './agency.js';
import { BRAND, businessBrandKey, parseBrandKey, portalLinkFor, portalUrlFor } from "./brand.js";
import { getPlatformPool } from '../db/platformPool.js';

// Brand by host, part 2 (10 Nov 2026): the business's brand
// (core.tenants.signup_brand) when a caller does not name one. Test seam.
export const welcomeEmailDeps = {
  brandKeyOf: (tenantId) => businessBrandKey(() => getPlatformPool(), tenantId),
};

/** Every Portal link in an email context moved to the brand's Portal (IA: the context exactly as given). PURE. */
export function brandLinks(value, brandKey, iaPortal) {
  if (brandKey !== 'ida') return value;
  if (typeof value === 'string') return portalLinkFor(brandKey, value, iaPortal);
  if (Array.isArray(value)) return value.map((v) => brandLinks(v, brandKey, iaPortal));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, brandLinks(v, brandKey, iaPortal)]));
  return value;
}

const PORTAL_BASE = (process.env.PORTAL_BASE_URL
  || BRAND.portalUrl).replace(/\/+$/, '');

const DEFAULT_TIMEOUT_MS = 10_000;

// 2026-06-27 — Bug B fix. The welcome email is the AGENCY sending to a new
// customer, regardless of whether onboarding flowed through Path A
// (self-serve checkout) or Path B (agency wizard). The LUMEN-API
// campaign / recipient / event rows must land in the AGENCY's SPARK history
// (NOT the client tenant's). Previously this helper passed the CLIENT
// tenantId through, which wrote campaigns into the client's SPARK.
//
// 2026-09-01 — that agency is no longer the hardcoded Intelligent Analytics
// GUID. lib/agency.js resolves it from core.tenants for the tenant being
// welcomed (agency_client → its provider; direct → the platform owner) and
// never throws: a lookup failure degrades to the historical constant, so a
// welcome email can never be lost to this change.

// Template keys live in lumen.email_template (LUMEN-API migration 005+).
// These are the canonical onboarding welcome templates the Portal admin
// can edit under SPARK > Templates > System.
export const TEMPLATE_KEY_CLIENT_ONBOARD = 'welcome_email_client_onboard';
export const TEMPLATE_KEY_SELF_ONBOARD   = 'welcome_email_self_onboard';
/** AI website in minutes (6 Nov 2026): the website is ready (LUMEN migration 237). */
export const TEMPLATE_KEY_WEBSITE_READY  = 'website_ready';

function getLumenBase() {
  return (process.env.LUMEN_API_BASE_URL
    || process.env.SPARK_API_BASE_URL
    || '').replace(/\/+$/, '');
}

function getInternalToken() {
  // Prefer a dedicated email-internal token; fall back to the walkthrough
  // seed token so the first deploy doesn't need a separate KV provision.
  return process.env.LUMEN_EMAIL_INTERNAL_TOKEN
    || process.env.LUMEN_WALKTHROUGH_SEED_TOKEN
    || process.env.WALKTHROUGH_SEED_INTERNAL_TOKEN
    || '';
}

/**
 * Build the activation URL the customer clicks from the email.
 */
export function buildActivationUrl({ email, setupToken, tenantId, brandKey = 'ia' }) {
  // 2026-07-31 (Brandon) — was `/welcome?email=&setup_token=&tenant_id=`, whose
  // token is 48h + single-use; clients repeatedly hit dead links. The token was
  // never load-bearing: /onboarding/activate's only output is a `signup_url`
  // pointing at exactly the URL below, so it merely gated a redirect to a page
  // that is public anyway. Email the destination directly instead.
  //
  // AppGate (unauthenticated + `welcome=1`) fires login({create:true, loginHint})
  // → MSAL prompt='create' → branded Entra External ID registration page with
  // the email pre-filled; the client sets their own password.
  //
  // Security unchanged: this link grants nothing on its own. Entra emails a
  // one-time code to the address before creating the account, and tenant access
  // comes solely from the PENDING core.tenant_invitations row for that exact
  // email + tenant. `setupToken`/`tenantId` are kept in the signature so callers
  // (and the legacy /welcome + resend flow) are untouched.
  // See overnight-report/CLIENT_PORTAL_LOGIN_SOP.md.
  void setupToken; void tenantId;
  const params = new URLSearchParams({
    welcome: "1",
    prefill_email: email,
  });
  return `${portalUrlFor(brandKey, PORTAL_BASE)}/app?${params.toString()}`;
}

/**
 * Generate a one-time setup token (32-byte URL-safe base64). Caller persists
 * the SHA-256 hash on arion.signup_session.welcome_token (F-SEC1.1 / .3) so
 * platform-api can validate the inbound plaintext token via constant-time
 * hash compare. 72h TTL is enforced at the read side.
 */
/**
 * The email at payment (template welcome_email_self_onboard): the sign-in link
 * ({{welcome link}}) and the link back into the website setup ({{onboarding
 * link}}), with the plan as {{product list}} (Brandon, 6 Nov 2026: sign-in
 * first, right after payment). Pure.
 */
export function paymentWelcome({ email, tenantId, sessionId, planName = 'ARION', billingCycle = 'monthly', brandKey = 'ia', payment = null }) {
  const portalBase = portalUrlFor(brandKey, (process.env.PORTAL_BASE_URL || BRAND.portalUrl).replace(/\/+$/, ''));
  const setupPath = `/pricing/onboarding?session_id=${encodeURIComponent(sessionId)}`;
  const onboardingLink = `${portalBase}${setupPath}`;
  // The sign-up comes back to the website setup (return_to, which the Portal's
  // AppGate follows only to this page once the sign-in is checked), and the
  // setup page moves on by itself (6 Nov 2026). The Portal's "Create my
  // sign-in" button builds this same link (src/arion/build/signInLink.ts).
  const signInLink = `${buildActivationUrl({ email, setupToken: null, tenantId, brandKey })}&return_to=${encodeURIComponent(setupPath)}`;
  // The plan as people read it: "ARION Business", never a bare "Business".
  const plan = /^arion\b/i.test(String(planName || '').trim()) ? String(planName).trim() : `ARION ${String(planName || '').trim()}`.trim();
  return {
    onboardingLink,
    signInLink,
    extraContext: {
      plan_name: plan,
      billing_cycle: billingCycle,
      stripe_session_id: sessionId,
      vars: {
        welcome_link: signInLink, onboarding_link: onboardingLink, product_list: plan,
        // A paid sign-up only (8 Dec 2026): the template shows its payment line when payment_receipt_link is set.
        ...(payment?.receiptLink ? { payment_amount: payment.amount, payment_receipt_link: payment.receiptLink } : {}),
      },
    },
  };
}

export function generateSetupToken() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return Buffer.from(buf).toString('base64url');
}

/**
 * Send the "your site is ready" + CIAM activation email via LUMEN-API.
 *
 * @param {object} args
 * @param {string} args.toEmail                  - recipient email address
 * @param {string} args.firstName                - falls back to "there"
 * @param {string} args.brandName                - business name from questionnaire
 * @param {string} args.tenantId                 - core tenant id
 * @param {string} [args.wpAdminUrl]             - e.g. https://example.com/wp-admin/
 * @param {string} [args.wpAdminLogin]
 * @param {string} [args.wpAdminPassword]
 * @param {string} args.setupToken               - plaintext one-time token
 * @param {string} [args.iaPluginDownloadUrl]    - manual install fallback URL
 * @param {boolean} [args.existingWebsite=false] - true for BYO-WP onboarding
 * @param {('client_onboard'|'self_onboard')} [args.path='client_onboard']
 *   - which template family to use. 'client_onboard' = founder wizard or
 *     migration script; 'self_onboard' = post-checkout self-serve flow.
 * @param {string[]} [args.productList]          - product slugs the buyer just
 *   purchased (e.g. ['arion','oliver']); rendered in self-onboard welcome.
 * @param {string} [args.onboardingLink]         - deep link to the post-CIAM
 *   orientation page for self-onboard flow.
 * @param {object} [args.extraContext]           - additional merge-tag vars
 *   to forward to LUMEN-API for template rendering.
 * @param {number} [args.timeoutMs]              - per-request timeout override
 * @returns {Promise<{
 *   ok: boolean,
 *   campaign_id?: string,
 *   message_id?: string,
 *   template_key?: string,
 *   error?: string,
 *   status?: number,
 * }>}
 */
export async function sendOnboardingWelcomeEmail({
  toEmail,
  firstName,
  brandName,
  tenantId,
  wpAdminUrl,
  wpAdminLogin,
  wpAdminPassword,
  setupToken,
  iaPluginDownloadUrl = null,
  existingWebsite = false,
  alreadyRegistered = false,
  path = 'client_onboard',
  productList,
  onboardingLink,
  extraContext,
  timeoutMs,
  templateKey: templateKeyOverride = null,
  brandKey = null,
}) {
  if (!toEmail) return { ok: false, error: 'missing_recipient_email' };
  if (!tenantId) return { ok: false, error: 'missing_tenant_id' };
  // setupToken is required for client-onboard (post-provisioning email needs
  // a CIAM activation URL). It's optional for self-onboard (the post-Stripe
  // welcome happens before the customer ever sees CIAM — they get the
  // activation URL later, from the post-provisioning email).
  if (!setupToken && path !== 'self_onboard' && !alreadyRegistered) {
    return { ok: false, error: 'missing_setup_token' };
  }

  const base = getLumenBase();
  if (!base) {
    return { ok: false, error: 'lumen_api_base_url_not_configured' };
  }
  const internalToken = getInternalToken();
  if (!internalToken) {
    return { ok: false, error: 'lumen_email_internal_token_not_configured' };
  }

  const safeFirstName = (firstName || '').trim() || 'there';
  let welcomeLink = setupToken
    ? buildActivationUrl({ email: toEmail, setupToken, tenantId })
    : null;
  // PB-5 (existing-tenant-adds-product): if the tenant already has a registered
  // user, this ARION site is a SECOND product on an existing account — never
  // send a fresh CIAM activation link. Point the "welcome link" at the portal
  // login instead ("your ARION is ready — log in").
  if (alreadyRegistered) {
    const portalBase = (process.env.PORTAL_BASE_URL || BRAND.portalUrl).replace(/\/+$/, '');
    welcomeLink = `${portalBase}/app`;
  }

  // Path-based template selection. 'self_onboard' is for the Stripe-checkout
  // self-serve buyer; everything else (founder wizard, migration script,
  // existing-website admin onboard) is 'client_onboard'.
  const templateKey = templateKeyOverride || (path === 'self_onboard'
    ? TEMPLATE_KEY_SELF_ONBOARD
    : TEMPLATE_KEY_CLIENT_ONBOARD);

  // Context for LUMEN-API's mergeTagCatalog resolver. Templates use
  // user-friendly tags ({{first name}}, {{business name}}, {{welcome link}})
  // which the catalog maps to schema dot-paths (contact.first_name,
  // tenant.business_name, vars.welcome_link). Must be NESTED — previously this
  // helper sent flat snake_case (first_name, business_name) which never
  // resolved, so every welcome email rendered "Hi there" with a blank
  // business name and no activation link. Fixed 2026-06-27 alongside the
  // Bug B tenant-routing fix.
  const context = {
    contact: {
      first_name: safeFirstName,
      full_name:  safeFirstName,
      email:      toEmail,
    },
    tenant: {
      business_name: brandName || '',
    },
    vars: {
      welcome_link:    welcomeLink,
      onboarding_link: onboardingLink || null,
      product_list:    Array.isArray(productList) ? productList : undefined,
    },
    // Flat snake_case aliases preserved for any non-template consumer that
    // reads them directly (no template uses these, but keep for back-compat).
    first_name:        safeFirstName,
    business_name:     brandName || '',
    welcome_link:      welcomeLink,
    activation_link:   welcomeLink,
    existing_website:  Boolean(existingWebsite),
    wp_admin_url:      wpAdminUrl || null,
    wp_admin_login:    wpAdminLogin || null,
    wp_admin_password: wpAdminPassword || null,
    ia_plugin_download_url: iaPluginDownloadUrl || null,
    product_list:      Array.isArray(productList) ? productList : undefined,
    onboarding_link:   onboardingLink || undefined,
    ...(extraContext && typeof extraContext === 'object' ? extraContext : {}),
  };

  // Bug B fix (2026-06-27): SPARK pipeline routing uses the AGENCY tenant id.
  // The CLIENT tenant id continues to flow through `context.client_tenant_id`
  // for templates that want to reference it (e.g. activation URL already
  // carries it explicitly).
  const url = `${base}/api/v1/internal/email/send-by-template-key`;
  const sparkSenderTenantId = await resolveAgencyTenantId(tenantId);
  // Owner split: no agency could be determined — refused, never sent as IA.
  if (!sparkSenderTenantId) return { ok: false, error: "no_agency" };
  // The links follow the business's brand: an IDA business's open portal.getida.ai.
  const linkBrand = parseBrandKey(brandKey) ?? await welcomeEmailDeps.brandKeyOf(tenantId);
  const enrichedContext = {
    ...brandLinks(context, linkBrand, (process.env.PORTAL_BASE_URL || BRAND.portalUrl).replace(/\/+$/, '')),
    client_tenant_id: tenantId,
  };
  const body = JSON.stringify({
    tenantId: sparkSenderTenantId,
    templateKey,
    recipientEmail: toEmail,
    context: enrichedContext,
  });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type':    'application/json',
        'Accept':          'application/json',
        'x-internal-token': internalToken,
        'x-tenant-id':     sparkSenderTenantId,
      },
      body,
      signal: ctrl.signal,
    });

    let parsed = null;
    try { parsed = await res.json(); } catch { /* tolerate empty body */ }

    if (!res.ok) {
      const errMsg = parsed?.error
        || parsed?.message
        || `lumen_api_http_${res.status}`;
      console.error(
        `[welcomeEmail] LUMEN-API send-by-template-key ${res.status} ` +
        `tenant=${tenantId} template=${templateKey}: ${String(errMsg).slice(0, 300)}`
      );
      return {
        ok: false,
        error: String(errMsg).slice(0, 300),
        status: res.status,
        template_key: templateKey,
      };
    }

    const data = parsed?.data || parsed || {};
    return {
      ok: true,
      campaign_id:  data.campaign_id || data.campaignId || null,
      message_id:   data.message_id || data.messageId || null,
      template_key: templateKey,
    };
  } catch (err) {
    const reason = err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch_error');
    console.error(
      `[welcomeEmail] LUMEN-API send-by-template-key failed ` +
      `tenant=${tenantId} template=${templateKey}: ${reason}`
    );
    return { ok: false, error: reason, template_key: templateKey };
  } finally {
    clearTimeout(timer);
  }
}

export default { sendOnboardingWelcomeEmail, generateSetupToken, buildActivationUrl };

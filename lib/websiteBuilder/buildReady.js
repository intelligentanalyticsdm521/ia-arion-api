/**
 * lib/websiteBuilder/buildReady.js — when a self-serve build is ready (AI
 * website in minutes, step G): the buyer can get into their portal, and the
 * ready email says what the Ready screen says ("Your website is ready",
 * the preview, "Open my portal"; never a WordPress admin link).
 *
 * The same three things routes/onboarding/submit.js does at the end of the
 * WordPress pipeline, without the WordPress parts:
 *   - an activation token (its hash on arion.site.provisioning_details_json
 *     .welcome_token, 48 hours, read by routes/onboarding/activate.js)
 *   - the owner's invitation (core.tenant_invitations) and ARION switched on
 *   - the ready email through LUMEN (template website_ready, LUMEN migration
 *     237: your website is ready, See your website = vars.preview_link, Open my
 *     portal = the sign-in link; welcome_email_client_onboard if that LUMEN
 *     has not got it yet); never a WordPress admin link.
 * Consulting builds skip it: IA sends the client their invite from Ready
 * ("Send it to the client").
 */

import crypto from 'node:crypto';
import sql from 'mssql';

export const readyDeps = {
  generateSetupToken: async () => (await import('../welcomeEmail.js')).generateSetupToken(),
  buildActivationUrl: async (a) => (await import('../welcomeEmail.js')).buildActivationUrl(a),
  sendEmail: async (a) => (await import('../welcomeEmail.js')).sendOnboardingWelcomeEmail(a),
  invite: async (a) => {
    const { upsertTenantInvitation } = await import('../tenantInvitations.js');
    const { getPlatformPool } = await import('../../db/platformPool.js');
    return upsertTenantInvitation(await getPlatformPool(), a);
  },
  enableArion: async (tenantId) => (await import('../coreTenants.js')).enableServiceForTenant(tenantId, 'arion'),
};

/**
 * @returns {{ portalLink: string|null, email: object|null, problems: string[] }}
 */
export async function finishSelfServe(pool, { site, email, businessName, previewUrl }, deps = readyDeps) {
  const problems = [];
  let portalLink = null;
  try {
    const token = await deps.generateSetupToken();
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    await pool.request()
      .input('sid', sql.UniqueIdentifier, site.site_id)
      .input('hash', sql.NVarChar(128), hash)
      .input('exp', sql.NVarChar(40), expires)
      .query(`UPDATE arion.site SET
                provisioning_state = 'ready', provisioned_at = COALESCE(provisioned_at, SYSUTCDATETIME()),
                provisioning_details_json = JSON_MODIFY(JSON_MODIFY(JSON_MODIFY(COALESCE(provisioning_details_json, N'{}'),
                  '$.flow', N'ai_website_studio'), '$.welcome_token', @hash), '$.welcome_token_expires_at', @exp),
                updated_at = SYSDATETIMEOFFSET()
              WHERE site_id = @sid`);
    portalLink = await deps.buildActivationUrl({ email, setupToken: token, tenantId: site.tenant_id });
    if (email) {
      try { await deps.invite({ tenantId: site.tenant_id, email, roleKey: 'owner' }); } catch (e) { problems.push(`invitation: ${e.message}`); }
    }
    try { await deps.enableArion(site.tenant_id); } catch (e) { problems.push(`ARION switch-on: ${e.message}`); }
    let sent = null;
    if (email) {
      const mail = {
        toEmail: email, firstName: '', brandName: businessName, tenantId: site.tenant_id,
        wpAdminUrl: null, wpAdminLogin: null, wpAdminPassword: null, setupToken: token, path: 'client_onboard',
        extraContext: { website_ready: true, preview_link: previewUrl || null, vars: { welcome_link: portalLink, preview_link: previewUrl || null } },
      };
      // The website-ready email (LUMEN migration 237): your website is ready, See your website, Open my portal.
      sent = await deps.sendEmail({ ...mail, templateKey: 'website_ready' });
      // A LUMEN without that template yet: the welcome email still gets them in (it carries the sign-in link).
      if (sent && sent.ok === false && /template|not found|404/i.test(String(sent.error || ''))) sent = await deps.sendEmail(mail);
      if (sent && sent.ok === false) problems.push(`ready email: ${sent.error}`);
    }
    return { portalLink, email: sent, problems };
  } catch (e) {
    problems.push(e.message);
    return { portalLink, email: null, problems };
  }
}

export default { finishSelfServe };

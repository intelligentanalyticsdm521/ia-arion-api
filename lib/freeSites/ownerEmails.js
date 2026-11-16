// lib/freeSites/ownerEmails.js — the two emails a free website's owner gets
// (MOCKUP_FREE_SITES_2026-11-10 question 3, owner's answer 16 Nov 2026: "Agreed"):
//
//   free_site_resting_soon   7 days before a quiet free website rests (the daily
//                            check, lifecycle.js tick): sign in and it stays up.
//   free_site_taken_down     when IDA staff take the website down (lifecycle.js
//                            takeDown): what happened and that support can help.
//
// Both are SYSTEM templates in LUMEN (lumen.message_template, tenant
// 'iadm-platform', is_system = 1, category 'transactional'; LUMEN migration 318),
// sent through LUMEN's one templated sender, the door every system email from
// arion-api uses (lib/welcomeEmail.js, as the website-ready email does). They are
// never campaigns and never listed under SPARK > Campaigns.
//
// Merge tags (LUMEN src/lib/mergeTagCatalog.js, no new tag): {{business name}},
// {{preview link}} (the free address), {{welcome link}} (sign in). The staff
// member's take-down reason stays on the site's history and is not mailed.
// Never throws: an email that cannot go is a line on the result, the state
// change it follows already happened.

import sql from 'mssql';
import { freeSitesDomain } from './rules.js';
import { IDA_BRAND } from '../brand.js';

export const OWNER_TEMPLATES = Object.freeze({
  restingSoon: 'free_site_resting_soon',
  takenDown: 'free_site_taken_down',
});

/** Days of notice before a quiet free website rests. */
export const REST_NOTICE_DAYS = 7;

export const ownerEmailDeps = {
  /** The email the free sign-up used (arion.signup_session), and the business name on the site. */
  ownerOf: async (pool, site) => {
    const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id)
      .query('SELECT TOP 1 email FROM arion.signup_session WHERE site_id = @siteId ORDER BY created_at');
    let businessName = '';
    try {
      const { getPlatformPool } = await import('../../db/platformPool.js');
      const t = await (await getPlatformPool()).request().input('t', sql.UniqueIdentifier, site.tenant_id)
        .query('SELECT TOP 1 business_name FROM core.tenants WHERE tenant_id = @t');
      businessName = String(t.recordset?.[0]?.business_name || '').trim();
    } catch { businessName = ''; }
    return { email: r.recordset?.[0]?.email || null, businessName };
  },
  send: async (a) => (await import('../welcomeEmail.js')).sendOnboardingWelcomeEmail(a),
};

/** The email's links. Pure. */
export function ownerLinks(site, env = process.env) {
  const portal = String(env.PORTAL_BASE_URL_IDA || IDA_BRAND.portalUrl).replace(/\/+$/, '');
  const label = String(site?.free_address || '').toLowerCase();
  return {
    preview_link: label ? `https://${label}.${freeSitesDomain(env)}/` : null,
    welcome_link: `${portal}/app`,
  };
}

/**
 * Email a free website's owner.
 * @param {'restingSoon'|'takenDown'} kind
 * @returns {Promise<{ sent: boolean, templateKey: string, to?: string, error?: string }>}
 */
export async function emailOwner(pool, site, kind, { env = process.env } = {}, deps = ownerEmailDeps) {
  const templateKey = OWNER_TEMPLATES[kind];
  if (!templateKey) return { sent: false, templateKey: String(kind), error: 'unknown email' };
  try {
    const owner = await deps.ownerOf(pool, site);
    if (!owner?.email) return { sent: false, templateKey, error: 'no owner email on the sign-up' };
    const vars = ownerLinks(site, env);
    const out = await deps.send({
      toEmail: owner.email, firstName: '', brandName: owner.businessName || '', tenantId: site.tenant_id,
      alreadyRegistered: true, path: 'client_onboard', templateKey, brandKey: 'ida',
      extraContext: { free_site: true, vars, contact: { company: owner.businessName || '' }, tenant: { business_name: owner.businessName || '' } },
    });
    return out?.ok ? { sent: true, templateKey, to: owner.email } : { sent: false, templateKey, to: owner.email, error: String(out?.error || 'not sent') };
  } catch (e) {
    return { sent: false, templateKey, error: e.message };
  }
}

export default { emailOwner, ownerLinks, OWNER_TEMPLATES, REST_NOTICE_DAYS };

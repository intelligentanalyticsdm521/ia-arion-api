/**
 * lib/websiteBuilder/wordpressHost.js — the host for a NEW WordPress (PHP)
 * website (AI website in minutes, 6 Nov 2026): WordPress on IA's Hostinger
 * account with ONLY the IA plugin (Brandon: the rest of the plugin set is his
 * to name; lib/pluginStack.js stays for existing sites). The pages are the
 * Website Studio pages, put into WordPress by the IA plugin at publish
 * (lib/sitePublish/targets/wordpress.js, the plugin's compiled site): no
 * Elementor pages are made.
 *
 * The steps are routes/onboarding/submit.js's new-WordPress branch, without
 * the Elementor, Rank Math and AI page steps.
 *
 * Dev: the Hostinger stand-in (lib/hostingerStub.js) answers and nothing is
 * installed; a dev box without the stand-in is refused (never a real host
 * from a local database). The real path is NOT exercised on dev.
 */

import crypto from 'node:crypto';
import { hostingerStubActive, realPurchaseRefusal, stub } from '../hostingerStub.js';
import { wpAdminEmailFor } from "../wpAdminEmail.js";

const ARION_API_BASE = () => String(process.env.ARION_API_BASE_URL || '').replace(/\/+$/, '');

function password() {
  return crypto.randomBytes(18).toString('base64url');
}

async function waitForWp(domain, timeoutMs = 300_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(`https://${domain}/wp-json/`, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 10_000));
  }
  return false;
}

/**
 * @param {object} pool
 * @param {object} site       arion.site row
 * @param {object} a          { domain, businessName, ownerEmail }
 */
export async function setUpWordpressHost(pool, site, { domain, businessName, ownerEmail }, env = process.env) {
  if (hostingerStubActive(env)) return stub.wordpressHost(domain);
  const refusal = realPurchaseRefusal(env);
  if (refusal) throw Object.assign(new Error(refusal), { code: 'DEV_NO_REAL_HOST' });

  const hostinger = await import('../hostinger.js');
  const ssh = await import('../hostingerSsh.js');
  const { installPluginsForTier } = await import('../pluginStack.js');
  const { createProvisionCode } = await import('../provisionCodes.js');

  const orderId = Number(env.HOSTINGER_DEFAULT_ORDER_ID || 0);
  if (!orderId) throw Object.assign(new Error('HOSTINGER_DEFAULT_ORDER_ID is not set: WordPress cannot be hosted yet.'), { code: 'NOT_CONFIGURED' });
  const created = await hostinger.createWebsite({ domain, orderId, datacenterCode: env.HOSTINGER_DEFAULT_DATACENTER || undefined });
  if (!created?.ok && !String(created?.error || '').includes('Domain already in use')) throw new Error(`The WordPress host could not be made: ${created?.error || 'no answer'}`);
  const username = created?.data?.username || env.HOSTINGER_DEFAULT_USERNAME;
  if (!username) throw new Error('Hostinger gave no account name for the new host (HOSTINGER_DEFAULT_USERNAME is not set).');

  const suffix = String(site.tenant_id).slice(0, 8).toLowerCase().replace(/-/g, '');
  const db = await hostinger.createDatabase({ username, name: `arion_${suffix}`.slice(0, 18), user: `arion_${suffix}`.slice(0, 18), password: password(), websiteDomain: domain });
  if (!db?.ok && !/already exists/i.test(String(db?.error || ''))) throw new Error(`The WordPress database could not be made: ${db?.error}`);

  const adminEmail = wpAdminEmailFor(ownerEmail, env);
  const adminPassword = password();
  const wp = await hostinger.installWordPress({ username, domain, siteTitle: businessName, credentials: { email: adminEmail, login: 'iaadmin', password: adminPassword } });
  if (!wp?.ok && !/already exists/i.test(String(wp?.error || ''))) throw new Error(`WordPress could not be installed: ${wp?.error}`);
  if (!(await waitForWp(domain))) throw new Error(`${domain} did not answer within 5 minutes of installing WordPress.`);
  await ssh.ensureAdminPassword({ domain, adminLogin: 'iaadmin', adminEmail, adminPassword });
  await ssh.stripHostingerOnboardingPlugins(domain);
  if (ownerEmail) await ssh.createClientEditor({ domain, clientEmail: ownerEmail, clientFirstName: businessName, clientLastName: '' });

  const code = await createProvisionCode(pool, { tenantId: site.tenant_id, siteId: site.site_id, createdBy: 'ai_website_build', ttlDays: 14 });
  const result = await installPluginsForTier({
    domain, tier: site.arion_tier || 'lite', iaPluginDownloadUrl: `${ARION_API_BASE()}/plugin/download?token=${encodeURIComponent(code.code)}`, provisionCode: code.code,
    onlySlugs: ['intelligent-analytics'],
    // Comments off unless this business already turned them on (11 Nov 2026).
    allowComments: site.allow_comments === true || site.allow_comments === 1,
  });
  return { ok: true, stubbed: false, domain, note: `WordPress with the IA plugin${result?.failed?.length ? ` (${result.failed.length} problem${result.failed.length === 1 ? '' : 's'})` : ''}` };
}

export default { setUpWordpressHost };

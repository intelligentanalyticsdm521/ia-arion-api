// routes/arion/hosting.js — Hosting > Overview and Domain & DNS read their
// health from here (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
// work step 5): status, uptime this month, certificate, CDN, storage, the
// domain's registration and the DNS health check, plus the list of problems
// (empty when nothing is wrong, so the page says nothing it does not need to).
//
//   GET  /arion/sites/:siteId/hosting/health
//   POST /arion/sites/:siteId/hosting/check             run the daily checks now
//   PUT  /arion/sites/:siteId/hosting/domain-renewal    { autoRenew: true|false }
//
// Mounted in routes/arion.js under /sites/:siteId/hosting.

import { Router } from 'express';
import { BRAND, brandForKey, businessBrandKey } from '../../lib/brand.js';
import * as C from '../../lib/hosting/checks.js';
import * as S from '../../lib/hosting/store.js';
import { checkSiteNow } from '../../lib/hosting/runner.js';

/** Test seam: production never changes these. */
export const hostingDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  getPlatformPool: async () => (await import('../../db/platformPool.js')).getPlatformPool(),
  store: S,
  checkSiteNow,
  now: () => Date.now(),
  publishedStorage: async () => null,
};

function startOfMonthUtc(nowMs) {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function daysLeft(iso, nowMs) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.floor((t - nowMs) / C.DAY) : null;
}

function parseJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

/**
 * The health answer for one site. Pure over what was read, so the problem
 * rules are testable.
 */
export function buildHealth({ site, recent, month, open, nowMs, storage, teamName = BRAND.platformShortName }) {
  const last = recent[0] || null;
  const isUp = last ? (last.up === true || last.up === 1) : null;
  const downOpen = open.find((a) => a.kind === 'site_down') || null;
  const certDays = daysLeft(site.ssl_expiry, nowMs);
  // A host's temporary address, or a local test address: no domain of the business's to renew.
  const local = C.isLocalHost(site.domain);
  const onHost = C.onHostPlatform(site.domain) || local;
  const domainDays = onHost ? null : daysLeft(site.domain_expires_at, nowMs);
  const autoRenew = site.domain_auto_renew === true || site.domain_auto_renew === 1 ? true : site.domain_auto_renew === false || site.domain_auto_renew === 0 ? false : null;
  const dns = parseJson(site.dns_health_json);
  const problems = [];
  if (downOpen) problems.push({ kind: 'site_down', text: `Your website is not answering (since ${new Date(downOpen.opened_at).toUTCString()}). We check every few minutes and ${teamName} has been told.` });
  else if (isUp === false) problems.push({ kind: 'site_check_failed', text: 'The last check could not reach your website. One more failed check and we call it down.' });
  if (certDays != null && certDays < 0) problems.push({ kind: 'cert_expired', text: 'The security certificate has ended: visitors see a warning instead of your website.' });
  else if (certDays != null && certDays <= 14) problems.push({ kind: 'cert_expiring', text: `The security certificate ends in ${certDays} day${certDays === 1 ? '' : 's'} and has not renewed by itself.` });
  if (domainDays != null && domainDays < 0) problems.push({ kind: 'domain_expired', text: 'Your domain has expired: the website and email on it stop working until it is renewed.' });
  else if (domainDays != null && domainDays <= 60 && autoRenew !== true) problems.push({ kind: 'domain_expiring', text: `Your domain expires in ${domainDays} day${domainDays === 1 ? '' : 's'} and is not set to renew by itself.` });
  if (dns && dns.problems > 0) problems.push({ kind: 'dns', text: `${dns.problems} DNS record${dns.problems === 1 ? ' needs' : 's need'} attention. See Domain & DNS.` });

  return {
    site: { siteId: site.site_id, domain: C.hostOf(site.domain) || null, platform: site.publish_mode === 'static' ? 'static' : 'wordpress' },
    status: downOpen ? 'down' : isUp == null ? 'unknown' : isUp ? 'up' : 'checking',
    lastCheck: last ? { at: last.checked_at, ms: last.ms, statusCode: last.status_code, error: last.error || null } : null,
    uptimeMonth: { percent: month.total ? Math.round((month.up / month.total) * 10000) / 100 : null, checks: month.total },
    certificate: { validUntil: site.ssl_expiry || null, daysLeft: certDays, issuer: site.ssl_issuer || null, checkedAt: site.ssl_checked_at || null },
    cdn: { on: site.cdn_on == null ? null : !!site.cdn_on },
    storage: storage || { usedMb: site.storage_used_mb ?? null, limitMb: site.storage_limit_mb ?? null },
    domain: {
      name: onHost ? null : (C.registrableDomain(site.domain) || null),
      // A host's temporary address: nothing of the business's to renew.
      onHostAddress: onHost && !local,
      localAddress: local,
      expiresAt: onHost ? null : (site.domain_expires_at || null),
      daysLeft: domainDays,
      autoRenew,
      autoRenewBy: site.domain_auto_renew_by || null,
      registrar: site.domain_registrar || null,
      source: site.domain_source || null,
      checkedAt: site.domain_checked_at || null,
      warningSteps: C.RENEWAL_STEPS.map((s) => s.words),
    },
    dns: dns ? { ...dns, checkedAt: site.dns_checked_at || dns.checkedAt || null } : null,
    problems,
  };
}

async function healthFor(pool, site) {
  const nowMs = hostingDeps.now();
  const [recent, month, open, storage] = await Promise.all([
    hostingDeps.store.recentChecks(pool, site.site_id, 3),
    hostingDeps.store.checksSince(pool, site.site_id, startOfMonthUtc(nowMs)),
    hostingDeps.store.openAlerts(pool, site.site_id),
    hostingDeps.publishedStorage(pool, site).catch(() => null),
  ]);
  // The team that is told, in the business's own brand (IA or IDA; defect 13 Nov 2026).
  let teamName = BRAND.platformShortName;
  try { teamName = brandForKey(await businessBrandKey(() => hostingDeps.getPlatformPool(), site.tenant_id)).platformShortName; } catch { /* white-label name */ }
  return buildHealth({ site, recent, month, open, nowMs, storage, teamName });
}

const router = Router({ mergeParams: true });

router.get('/health', async (req, res) => {
  try {
    const pool = await hostingDeps.getPool();
    const site = await hostingDeps.store.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    res.json({ data: await healthFor(pool, site) });
  } catch (err) {
    console.error('[arion/hosting/health]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

router.post('/check', async (req, res) => {
  try {
    const pool = await hostingDeps.getPool();
    const site = await hostingDeps.store.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    let platformPool = null;
    try { platformPool = await hostingDeps.getPlatformPool(); } catch { /* alerts then go to IA only */ }
    await hostingDeps.checkSiteNow(pool, site, { platformPool, log: (m) => console.log(`[hosting:check] ${m}`) });
    const fresh = await hostingDeps.store.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    res.json({ data: await healthFor(pool, fresh) });
  } catch (err) {
    console.error('[arion/hosting/check]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

router.put('/domain-renewal', async (req, res) => {
  const v = req.body?.autoRenew;
  if (typeof v !== 'boolean') return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'autoRenew must be true or false', status: 400 } });
  try {
    const pool = await hostingDeps.getPool();
    const site = await hostingDeps.store.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });
    await hostingDeps.store.setOwnerAutoRenew(pool, site.site_id, v);
    const fresh = await hostingDeps.store.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    res.json({ data: await healthFor(pool, fresh) });
  } catch (err) {
    console.error('[arion/hosting/domain-renewal]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

export default router;

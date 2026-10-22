// lib/hosting/runner.js — one run of the hosting checks, rung every five
// minutes by arion-func's hostingChecks timer through POST /internal/hosting/tick.
//
// Every run: each live website's uptime (one GET). Called DOWN after
// DOWN_AFTER_FAILURES failed checks in a row, and the owner and IA are told
// once; when it answers again they are told it is back.
// Once a day per website (the first run after 20 hours): its certificate, its
// domain's registration (public RDAP; the registrar's own answer where we have
// one) and its DNS health. A certificate or a domain that reaches a warning
// step is told once per step.
//
// KILL SWITCH: HOSTING_CHECKS_DISABLED=true (here and on arion-func) stops
// everything; HOSTING_ALERTS_DISABLED=true keeps checking but queues nothing.
// HOSTING_CHECK_ONLY_SITES (comma list of site ids) limits the run (dev).
//
// Fixture domains (example.com, .invalid, .test) are never checked: they do
// not exist. Loopback addresses (a dev WordPress on localhost) are checked
// over http for uptime only.

import * as C from './checks.js';
import * as S from './store.js';
import { sendHostingAlert } from './alerts.js';
import { businessDisplayName } from '../businessIdentityClient.js';

const DAILY_MS = 20 * C.HOUR;

function isLoopback(domain) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(domain || '').trim());
}

/** Should this website be checked at all? */
export function checkable(site) {
  if (!site?.domain) return false;
  if (isLoopback(site.domain)) return true;
  return !C.isLocalHost(site.domain);
}

function stale(at, nowMs) {
  return !at || nowMs - new Date(at).getTime() > DAILY_MS;
}

/**
 * @param {object} pool services pool
 * @param {object} [opts] { env, platformPool, fetchImpl, now, log, probes, store, send, resolveName, budgetMs, forceDaily, onlySites }
 */
export async function runHostingTick(pool, opts = {}) {
  const env = opts.env || process.env;
  const log = opts.log || (() => {});
  const now = opts.now || Date.now;
  const P = {
    uptime: (url) => C.probeUptime(url, { fetchImpl: opts.fetchImpl }),
    cert: (host) => C.probeCertificate(host),
    domain: (d) => C.rdapLookup(d, { fetchImpl: opts.fetchImpl }),
    dns: (d) => C.readDns(d),
    ...(opts.probes || {}),
  };
  const store = { ...S, ...(opts.store || {}) };
  const send = opts.send || sendHostingAlert;
  const resolveName = opts.resolveName || ((t) => businessDisplayName(t));
  const summary = { sites: 0, checked: 0, up: 0, down: 0, daily: 0, alerts: 0, skipped: 0, more: false, notes: [] };

  if (env.HOSTING_CHECKS_DISABLED === 'true') {
    summary.notes.push('Hosting checks are switched off.');
    return summary;
  }
  const alertsOff = env.HOSTING_ALERTS_DISABLED === 'true';
  const onlySites = opts.onlySites || String(env.HOSTING_CHECK_ONLY_SITES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const started = now();
  const budget = opts.budgetMs || 4 * 60 * 1000;

  const sites = (await store.sitesToCheck(pool, { onlySites })).filter((s) => {
    if (checkable(s)) return true;
    summary.skipped += 1;
    return false;
  });
  summary.sites = sites.length;

  const alert = async (site, kind, alertKey, detail, { resolved = false } = {}) => {
    const claimed = await store.claimAlert(pool, { siteId: site.site_id, tenantId: site.tenant_id, kind, alertKey, detail, resolved });
    if (!claimed) return false;
    if (alertsOff) {
      await store.recordAlertOutcome(pool, { siteId: site.site_id, alertKey, outcome: { owner: 'alerts_off', ia: 'alerts_off' } });
      return true;
    }
    let email = null;
    try { email = await store.ownerEmail(opts.platformPool || null, site.tenant_id); } catch (e) { log(`owner address for ${site.site_id} not read: ${e.message}`); }
    let businessName = null;
    try { businessName = await resolveName(site.tenant_id); } catch { /* the identity never throws; belt and braces */ }
    const outcome = await send({
      pool, tenantId: site.tenant_id, siteId: site.site_id, alertKey,
      alert: { kind, domain: C.hostOf(site.domain), detail }, ownerEmail: email, businessName, env, log,
    });
    await store.recordAlertOutcome(pool, { siteId: site.site_id, alertKey, outcome });
    summary.alerts += 1;
    return true;
  };

  for (const site of sites) {
    if (now() - started > budget) { summary.more = true; summary.notes.push('Stopped at the time allowed; the next run continues.'); break; }
    try {
      // 1. Uptime.
      const url = C.uptimeUrl(site);
      const probe = await P.uptime(url);
      await store.recordUptime(pool, site.site_id, probe);
      // The CDN is read only from the public address (a dev uptime address on this machine says nothing about it).
      if (probe.status != null && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(String(url))) await store.saveCdn(pool, site.site_id, probe.cdn);
      summary.checked += 1;
      if (probe.up) summary.up += 1; else summary.down += 1;

      const open = await store.openAlert(pool, site.site_id, 'site_down');
      if (!probe.up && !open) {
        const recent = await store.recentChecks(pool, site.site_id, C.DOWN_AFTER_FAILURES);
        const allDown = recent.length >= C.DOWN_AFTER_FAILURES && recent.every((r) => !(r.up === true || r.up === 1));
        if (allDown) {
          const since = recent[recent.length - 1].checked_at;
          const sinceIso = new Date(since).toISOString();
          await alert(site, 'site_down', `down:${sinceIso.slice(0, 16)}`, { since: sinceIso, reason: probe.error || null });
        }
      } else if (probe.up && open) {
        await store.resolveAlert(pool, open.alert_id);
        const downMinutes = Math.max(1, Math.round((now() - new Date(open.opened_at).getTime()) / C.MINUTE));
        await alert(site, 'site_up', `up:${String(open.alert_key).replace(/^down:/, '')}`, { downMinutes }, { resolved: true });
      }

      // 2. Once a day: certificate, domain, DNS (real public domains only).
      if (!isLoopback(site.domain) && (opts.forceDaily || stale(site.ssl_checked_at, now()) || stale(site.domain_checked_at, now()) || stale(site.dns_checked_at, now()))) {
        summary.daily += 1;
        const host = C.hostOf(site.domain);
        const cert = await P.cert(host);
        await store.saveCertificate(pool, site.site_id, cert);
        const certEnd = cert.validTo || site.ssl_expiry;
        const certStep = C.dueStep(certEnd, now(), C.CERT_STEPS);
        if (certEnd) await store.resolveAlertsOfKind(pool, site.site_id, 'cert_expiry', `cert:${new Date(certEnd).toISOString().slice(0, 10)}:`);
        if (certStep) {
          await alert(site, 'cert_expiry', `cert:${new Date(certEnd).toISOString().slice(0, 10)}:${certStep.key}`, { step: certStep.key, words: certStep.words, endsAt: new Date(certEnd).toISOString() });
        }

        // A host's temporary address has no registration of the business's own.
        const dom = C.onHostPlatform(site.domain) ? { expiresAt: null, registrar: null, autoRenew: null, source: 'host' } : await P.domain(site.domain);
        await store.saveDomain(pool, site.site_id, dom);
        const domEnd = dom.source === 'host' ? null : (dom.expiresAt || site.domain_expires_at);
        const autoRenew = site.domain_auto_renew_by === 'owner' ? site.domain_auto_renew : (dom.autoRenew ?? site.domain_auto_renew);
        if (domEnd) await store.resolveAlertsOfKind(pool, site.site_id, 'domain_renewal', `domain:${new Date(domEnd).toISOString().slice(0, 10)}:`);
        if (domEnd && !(autoRenew === true || autoRenew === 1)) {
          const step = C.dueStep(domEnd, now(), C.RENEWAL_STEPS);
          if (step) {
            await alert(site, 'domain_renewal', `domain:${new Date(domEnd).toISOString().slice(0, 10)}:${step.key}`, {
              step: step.key, words: step.words, endsAt: new Date(domEnd).toISOString(), registrar: dom.registrar || site.domain_registrar || null,
            });
          }
        }

        const rec = await P.dns(site.domain);
        const verdict = C.judgeDns(rec, opts.expectedFor ? opts.expectedFor(site) : expectedFromEnv(env));
        await store.saveDnsHealth(pool, site.site_id, { ...verdict, checkedAt: new Date(now()).toISOString() });
      }
    } catch (e) {
      summary.notes.push(`A website could not be checked: ${e.message}`);
      log(`site ${site.site_id}: ${e.stack || e.message}`);
    }
  }
  return summary;
}

/** Where websites should point, from configuration (HOSTING_EXPECTED_IPS, HOSTING_EXPECTED_CNAMES). */
export function expectedFromEnv(env = process.env) {
  const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { ips: list(env.HOSTING_EXPECTED_IPS), cnameSuffixes: list(env.HOSTING_EXPECTED_CNAMES) };
}

/** One website's daily checks now (Domain & DNS "Check now"). */
export async function checkSiteNow(pool, site, opts = {}) {
  // A machine limited to some sites (HOSTING_CHECK_ONLY_SITES, dev) checks no other site, even on request.
  const env = opts.env || process.env;
  const only = String(env.HOSTING_CHECK_ONLY_SITES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (only.length && !only.includes(String(site.site_id).toLowerCase())) {
    return { sites: 0, checked: 0, up: 0, down: 0, daily: 0, alerts: 0, skipped: 1, more: false, notes: ['This website is not checked from here.'] };
  }
  return runHostingTick(pool, { ...opts, onlySites: [site.site_id], forceDaily: true, store: { ...(opts.store || {}), sitesToCheck: async () => [site] } });
}

export default { runHostingTick, checkSiteNow, checkable, expectedFromEnv };

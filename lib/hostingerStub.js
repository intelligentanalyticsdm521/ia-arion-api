/**
 * lib/hostingerStub.js — the dev stand-in for IA's Hostinger account (AI
 * website in minutes, 6 Nov 2026). On dev nothing is ever bought: a domain
 * purchase, its DNS records and certificate, and a WordPress host answer
 * from here instead, and every answer says it was the stand-in (stubbed).
 *
 * Same guardrails as lib/websiteBuilder/aiDevStub.js, all PRESENCE checks on
 * a dev marker (reference_absence_based_guards_fail_open):
 *   1. ARION_HOSTINGER_DEV_STUB is "1"/"true",
 *   2. NODE_ENV is not production,
 *   3. the database is local.
 *
 * And the other way round: a process on a LOCAL database may never make a
 * real Hostinger purchase (realPurchaseRefusal), stub on or off. A dev box
 * that forgot the flag gets a plain refusal, not a bill.
 */

import { isLocalDatabase } from './websiteBuilder/aiDevStub.js';

export function hostingerStubActive(env = process.env) {
  const on = ['1', 'true'].includes(String(env.ARION_HOSTINGER_DEV_STUB || '').toLowerCase());
  if (!on) return false;
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') return false;
  return isLocalDatabase(env);
}

/** Why a real purchase may not happen in this process, or null when it may. */
export function realPurchaseRefusal(env = process.env) {
  if (isLocalDatabase(env)) return 'This is a development copy: domains are never bought here (set ARION_HOSTINGER_DEV_STUB=1 to use the stand-in).';
  return null;
}

/** The stand-in's answers. Deterministic per domain. */
export const stub = {
  /** The TLD's regular yearly price in cents, as the catalog would say. */
  yearlyCents(domain) {
    const tld = String(domain || '').split('.').slice(1).join('.').toLowerCase();
    return { com: 1599, net: 1799, co: 2999, org: 1499, io: 5999, online: 3499, shop: 3999 }[tld] ?? null;
  },
  available(domain) {
    // A name with "taken" in it is taken, so the screen's taken branch can be clicked.
    return !/taken/i.test(String(domain));
  },
  async whois(profile) {
    return { ok: true, stubbed: true, data: { id: 900000 + (String(profile?.whois_details?.company_name || '').length % 1000), tld: profile?.tld } };
  },
  async purchase(domain) {
    return { ok: true, stubbed: true, vendorRef: `stub-order-${String(domain).toLowerCase()}` };
  },
  async dns(domain, records) {
    return { ok: true, stubbed: true, domain, records };
  },
  async certificate(domain) {
    return { ok: true, stubbed: true, domain, status: 'issued (stand-in)' };
  },
  /**
   * IA's domain portfolio on the stand-in (Add a website, "I already own one", 15 Nov 2026): getida.ai
   * (bought in IA's account) and any name with "inaccount" in it, so the "we have it already" branch
   * can be clicked; ARION_HOSTINGER_STUB_PORTFOLIO (comma list) replaces the list.
   */
  inPortfolio(domain, env = process.env) {
    const d = String(domain || '').toLowerCase();
    const list = String(env.ARION_HOSTINGER_STUB_PORTFOLIO || 'getida.ai').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    return list.includes(d) || /inaccount/.test(d);
  },
  /** A domain owned elsewhere whose nameservers point to us on the stand-in: any name with "pointed" in it. */
  pointsToUs(domain) {
    return /pointed/i.test(String(domain || ''));
  },
  async wordpressHost(domain) {
    return { ok: true, stubbed: true, domain, note: 'WordPress host and the IA plugin: the dev stand-in (nothing installed).' };
  },
};

export default { hostingerStubActive, realPurchaseRefusal, stub };

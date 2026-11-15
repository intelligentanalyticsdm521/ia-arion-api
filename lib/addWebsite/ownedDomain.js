/**
 * lib/addWebsite/ownedDomain.js - Add a website, step 3 "I already own one" (MOCKUP_ADD_A_WEBSITE_2026-11-11,
 * approved 15 Nov 2026). Brandon's ask behind it: getida.ai, a domain already in IA's Hostinger account,
 * set up entirely from the software, static, never by hand in hPanel.
 *
 *   in our account   the domain is in IA's Hostinger portfolio (lib/hostinger.js listDomains): the
 *                    website is set up at once (lib/websiteBuilder/staticHost.js setUpDomainHost: a
 *                    Hostinger website for the domain on IA's hosting order, the SFTP target into
 *                    domains/<domain>/public_html, publish_mode static, the form token; Hostinger
 *                    makes its DNS).
 *   points to us     owned elsewhere, but its nameservers are Hostinger's already (lib/dnsVerifier.js
 *                    verifyHostingerNameservers, the existing bring-your-own-domain check): the same.
 *   elsewhere        the steps to point it at us; the website starts on its free address, and
 *                    POST /arion/sites/add-website/:siteId/check-domain finishes setUpDomainHost once
 *                    the nameservers point to us.
 *
 * Dev: the Hostinger stand-in (lib/hostingerStub.js inPortfolio / pointsToUs) answers; nothing real is
 * ever asked or made from a local database.
 */
import { hostingerStubActive, stub } from '../hostingerStub.js';

/** Hostinger's nameservers, the ones a domain points to (lib/dnsVerifier.js: *.dns-parking.com). */
export const HOSTINGER_NAMESERVERS = Object.freeze(['ns1.dns-parking.com', 'ns2.dns-parking.com']);

const FQDN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

/** "https://www.GetIDA.ai/" -> "getida.ai", or null when it is not a domain name. PURE. */
export function cleanDomain(input) {
  const d = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return d && d.length <= 253 && FQDN.test(d) ? d : null;
}

/** Is the domain in a Hostinger portfolio answer (an array, or { data: [...] })? PURE. */
export function portfolioHas(answer, domain) {
  const rows = Array.isArray(answer) ? answer : Array.isArray(answer?.data) ? answer.data : null;
  if (!rows) return null;
  const d = String(domain).toLowerCase();
  return rows.some((r) => String(r?.domain || r?.name || '').toLowerCase() === d);
}

/**
 * What to do with a domain the business owns. PURE.
 * @returns {'set_up_now' | 'nameservers'}
 */
export function ownDomainPlan({ inOurAccount, pointsToUs }) {
  return inOurAccount === true || pointsToUs === true ? 'set_up_now' : 'nameservers';
}

/** The steps, in the words the screen shows. PURE. */
export function nameserverSteps(domain, nameservers = HOSTINGER_NAMESERVERS) {
  return [
    `Sign in where you bought ${domain} (the company you pay for it).`,
    `Change its nameservers to ${nameservers.join(' and ')}.`,
    `Come back here and press Check again. The change can take up to a day to spread.`,
  ];
}

export const ownedDeps = {
  listDomains: async () => (await import('../hostinger.js')).listDomains(),
  verifyNameservers: async (d) => (await import('../dnsVerifier.js')).verifyHostingerNameservers(d),
};

/**
 * Check a domain the business owns.
 * @returns {{ domain, inOurAccount: boolean|null, pointsToUs: boolean, plan, nameservers: string[], steps: string[],
 *             words: string, stubbed: boolean } | { problem: string }}
 */
export async function checkOwnedDomain(input, { env = process.env, deps = ownedDeps } = {}) {
  const domain = cleanDomain(input);
  if (!domain) return { problem: `"${String(input || '').trim()}" is not a domain name. Type it like yourbusiness.com.` };
  const stubbed = hostingerStubActive(env);
  let inOurAccount = null;
  let pointsToUs = false;
  let current = [];
  if (stubbed) {
    inOurAccount = stub.inPortfolio(domain, env);
    pointsToUs = stub.pointsToUs(domain);
  } else {
    try { inOurAccount = portfolioHas(await deps.listDomains(), domain); } catch { inOurAccount = null; }
    if (inOurAccount !== true) {
      try {
        const ns = await deps.verifyNameservers(domain);
        pointsToUs = ns?.pointsToHostinger === true;
        current = Array.isArray(ns?.nameservers) ? ns.nameservers : [];
      } catch { pointsToUs = false; }
    }
  }
  const plan = ownDomainPlan({ inOurAccount, pointsToUs });
  const words = inOurAccount === true
    ? `${domain} is already in your account with us. We set it up for you: nothing to do.`
    : pointsToUs
      ? `${domain} already points to us. We set it up for you: nothing to do.`
      : `${domain} is with another company. Point it to us and your website moves to it; until then it shows on a free address.`;
  return { domain, inOurAccount: inOurAccount === true, pointsToUs, plan, nameservers: [...HOSTINGER_NAMESERVERS], current, steps: plan === 'nameservers' ? nameserverSteps(domain) : [], words, stubbed };
}

export default { checkOwnedDomain, cleanDomain, portfolioHas, ownDomainPlan, nameserverSteps, HOSTINGER_NAMESERVERS };

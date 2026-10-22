// lib/hosting/checks.js — the hosting checks for one website: is it up, when
// does its certificate end, when does its domain end, and do its DNS records
// point where they should (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
// work step 5, hosting alerts; Hosting > Overview and Domain & DNS).
//
// Pure decisions (the warning steps, the DNS verdicts, the words) are separate
// from the probes (fetch, TLS, DNS, RDAP), and every probe takes its network
// through an argument, so the tests never touch the internet.
//
// Nothing here writes or sends. lib/hosting/runner.js stores and alerts.

import tls from 'node:tls';

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Domain renewal warnings for a domain that does not renew by itself (Brandon, 22 Oct 2026). */
export const RENEWAL_STEPS = Object.freeze([
  { key: '60d', ms: 60 * DAY, words: '60 days' },
  { key: '30d', ms: 30 * DAY, words: '30 days' },
  { key: '15d', ms: 15 * DAY, words: '15 days' },
  { key: '7d', ms: 7 * DAY, words: '7 days' },
  { key: '48h', ms: 48 * HOUR, words: '48 hours' },
  { key: '24h', ms: 24 * HOUR, words: '24 hours' },
]);

/**
 * Certificate warnings. Every certificate we serve renews by itself about 30
 * days before it ends, so a certificate with 14 days left has already failed
 * to renew once: that is when a person needs to hear about it.
 */
export const CERT_STEPS = Object.freeze([
  { key: '14d', ms: 14 * DAY, words: '14 days' },
  { key: '7d', ms: 7 * DAY, words: '7 days' },
  { key: '3d', ms: 3 * DAY, words: '3 days' },
  { key: '1d', ms: 1 * DAY, words: '1 day' },
]);

/** A site is called down after this many failed checks in a row (one blip is not an outage). */
export const DOWN_AFTER_FAILURES = 2;

/**
 * The warning step an end date is in: the SMALLEST step whose window has been
 * reached. 'expired' once the date has passed, null when no step is reached.
 * @returns {{key:string, ms:number, words:string}|{key:'expired'}|null}
 */
export function dueStep(endsAt, nowMs, steps) {
  if (!endsAt) return null;
  const end = new Date(endsAt).getTime();
  if (!Number.isFinite(end)) return null;
  const left = end - nowMs;
  if (left <= 0) return { key: 'expired', ms: 0, words: 'now' };
  let hit = null;
  for (const s of steps) if (left <= s.ms) hit = s; // steps run largest to smallest
  return hit;
}

/** The host name a domain column holds (no scheme, no path, no port). */
export function hostOf(domain) {
  const d = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return d.replace(/:\d+$/, '').replace(/\.$/, '');
}

/** A loopback or dev address (localhost:8084): checked over http, never sent to RDAP or public DNS. */
export function isLocalHost(domain) {
  const h = hostOf(domain);
  // Our dev fixtures live UNDER example.com/.net/.org (summitlawnco.example.com);
  // the bare example.org is the public test domain itself and does answer.
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost') || h.endsWith('.test') || h.endsWith('.invalid') || h.endsWith('.example') || /\.example\.(com|net|org)$/.test(h);
}

/** The address the uptime check asks. */
export function uptimeUrl(site) {
  if (site?.uptime_url) return String(site.uptime_url);
  const raw = String(site?.domain || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw.endsWith('/') ? raw : `${raw}/`;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(raw);
  return `${local ? 'http' : 'https'}://${raw.replace(/\/+$/, '')}/`;
}

// Two-label public suffixes we meet (a short list on purpose: a wrong guess
// asks RDAP about the parent, which answers "not found" and is shown as unknown).
const TWO_LABEL_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'com.br', 'co.za', 'com.mx', 'co.in', 'co.jp']);

// A temporary address on a host's own domain (before a business has its own
// domain): there is no registration of the business's to renew or warn about.
export const HOST_PLATFORM_SUFFIXES = Object.freeze(['hostingersite.com', 'azurestaticapps.net', 'azurewebsites.net', 'pages.dev', 'netlify.app', 'github.io', 'web.app', 'vercel.app']);

/** Is this address a host's temporary one (no domain of the business's own)? */
export function onHostPlatform(domain) {
  const h = hostOf(domain);
  return HOST_PLATFORM_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}

/** The registrable domain (www.shop.example.co.uk → example.co.uk). */
export function registrableDomain(domain) {
  const h = hostOf(domain).replace(/^www\./, '');
  const parts = h.split('.').filter(Boolean);
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return TWO_LABEL_SUFFIXES.has(last2) ? parts.slice(-3).join('.') : last2;
}

/* ── Probes ─────────────────────────────────────────────────────────────── */

/**
 * Is the page answering? Up = an answer below 500 inside the time allowed.
 * @returns {Promise<{up:boolean, status:number|null, ms:number, error:string|null}>}
 */
export async function probeUptime(url, { fetchImpl = globalThis.fetch, timeoutMs = 10_000, nowMs = Date.now } = {}) {
  const started = nowMs();
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': 'IA-Uptime/1.0 (+uptime check)', accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Read the body so the connection is not left hanging.
    try { await res.arrayBuffer(); } catch { /* the status is what counts */ }
    const ms = nowMs() - started;
    return { up: res.status < 500, status: res.status, ms, cdn: detectCdn(res.headers), error: res.status >= 500 ? `The website answered with an error (${res.status})` : null };
  } catch (e) {
    const ms = nowMs() - started;
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { up: false, status: null, ms, cdn: null, error: timedOut ? `No answer within ${Math.round(timeoutMs / 1000)} seconds` : 'The website could not be reached' };
  }
}

/**
 * Which CDN answered, from the response headers; null when none is visible.
 * (LiteSpeed's own page cache is not a CDN and is not counted.)
 */
export function detectCdn(headers) {
  const get = (k) => {
    try { return headers?.get ? headers.get(k) : headers?.[k] ?? null; } catch { return null; }
  };
  const server = String(get('server') || '').toLowerCase();
  if (get('x-hcdn-request-id') || get('x-hcdn-cache-status') || server.includes('hcdn')) return 'Hostinger CDN';
  if (get('cf-ray') || server === 'cloudflare') return 'Cloudflare';
  if (get('x-amz-cf-id')) return 'CloudFront';
  if (get('x-azure-ref')) return 'Azure Front Door';
  if (get('x-served-by') && /cache-/.test(String(get('x-served-by')))) return 'Fastly';
  if (get('x-bunny-request-id') || server.includes('bunnycdn')) return 'Bunny CDN';
  return null;
}

/**
 * The certificate a host serves.
 * @returns {Promise<{validTo:string|null, validFrom:string|null, issuer:string|null, names:string[], trusted:boolean, error:string|null}>}
 */
export function probeCertificate(host, { port = 443, timeoutMs = 10_000, connect = tls.connect } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let socket;
    try {
      socket = connect({ host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
        const cert = socket.getPeerCertificate();
        const trusted = socket.authorized === true;
        socket.end();
        if (!cert || !cert.valid_to) return finish({ validTo: null, validFrom: null, issuer: null, names: [], trusted: false, error: 'No certificate was offered' });
        const names = String(cert.subjectaltname || '').split(',').map((s) => s.trim().replace(/^DNS:/, '')).filter(Boolean);
        const issuer = cert.issuer ? (cert.issuer.O || cert.issuer.CN || null) : null;
        finish({
          validTo: new Date(cert.valid_to).toISOString(),
          validFrom: cert.valid_from ? new Date(cert.valid_from).toISOString() : null,
          issuer, names, trusted,
          error: trusted ? null : 'The certificate is not trusted by browsers',
        });
      });
      socket.on('timeout', () => { socket.destroy(); finish({ validTo: null, validFrom: null, issuer: null, names: [], trusted: false, error: 'No answer on the secure port' }); });
      socket.on('error', () => finish({ validTo: null, validFrom: null, issuer: null, names: [], trusted: false, error: 'The secure connection failed' }));
    } catch {
      finish({ validTo: null, validFrom: null, issuer: null, names: [], trusted: false, error: 'The secure connection failed' });
    }
  });
}

/**
 * The domain's registration from public RDAP (works for any registrar).
 * RDAP does not say whether a domain renews by itself, so autoRenew is null.
 * @returns {Promise<{expiresAt:string|null, registrar:string|null, autoRenew:null, source:'rdap', error:string|null}>}
 */
export async function rdapLookup(domain, { fetchImpl = globalThis.fetch, timeoutMs = 10_000, base = 'https://rdap.org' } = {}) {
  const name = registrableDomain(domain);
  try {
    const res = await fetchImpl(`${base}/domain/${encodeURIComponent(name)}`, {
      // rdap.org refuses a request without a user agent (403 from Node's fetch, found on dev).
      headers: { accept: 'application/rdap+json, application/json', 'user-agent': 'IA-Hosting-Checks/1.0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { expiresAt: null, registrar: null, autoRenew: null, source: 'rdap', error: res.status === 404 ? 'The domain registry has no record of this domain' : `The domain registry did not answer (${res.status})` };
    const body = await res.json();
    return { ...parseRdap(body), autoRenew: null, source: 'rdap', error: null };
  } catch {
    return { expiresAt: null, registrar: null, autoRenew: null, source: 'rdap', error: 'The domain registry could not be reached' };
  }
}

/** Expiration date and registrar name out of an RDAP domain answer. */
export function parseRdap(body) {
  const events = Array.isArray(body?.events) ? body.events : [];
  const exp = events.find((e) => /expiration/i.test(String(e?.eventAction || '')));
  const expiresAt = exp?.eventDate && Number.isFinite(new Date(exp.eventDate).getTime()) ? new Date(exp.eventDate).toISOString() : null;
  let registrar = null;
  for (const ent of Array.isArray(body?.entities) ? body.entities : []) {
    if (!Array.isArray(ent?.roles) || !ent.roles.includes('registrar')) continue;
    const vcard = Array.isArray(ent.vcardArray) ? ent.vcardArray[1] : null;
    const fn = Array.isArray(vcard) ? vcard.find((v) => Array.isArray(v) && v[0] === 'fn') : null;
    registrar = (fn && fn[3]) || ent.handle || null;
    break;
  }
  return { expiresAt, registrar };
}

/* ── DNS health ─────────────────────────────────────────────────────────── */

export const DKIM_SELECTORS = Object.freeze(['default', 'selector1', 'selector2', 'google', 'k1', 's1', 's2', 'hostingermail1', 'hostingermail2', 'mail', 'dkim']);

function flatTxt(rows) {
  return (rows || []).map((r) => (Array.isArray(r) ? r.join('') : String(r)));
}

async function safe(fn) {
  try { return { ok: true, value: await fn() }; } catch (e) { return { ok: false, code: e?.code || 'ERROR' }; }
}

/**
 * Read the records that matter from public DNS.
 * @param {string} domain
 * @param {{resolver?: object, dkimSelectors?: string[]}} [opts]
 */
// A name that has no such record is an answer (ENODATA / ENOTFOUND); anything
// else means DNS could not be asked, and nothing may be concluded from it.
const NO_RECORD_CODES = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN', 'NODATA']);

const DOH = ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query'];
const RR = { A: 1, CNAME: 5, MX: 15, TXT: 16 };

/**
 * DNS over HTTPS (Google, then Cloudflare): the same public answer from any
 * network. A machine whose own resolver is down (found on dev: Node asked
 * 127.0.0.1 and was refused) still gets an answer, as lib/dnsVerifier.js does.
 */
export function dohResolver({ fetchImpl = globalThis.fetch, timeoutMs = 6000 } = {}) {
  async function ask(name, type) {
    let lastErr = null;
    for (const base of DOH) {
      try {
        const res = await fetchImpl(`${base}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) { lastErr = Object.assign(new Error(`DoH ${res.status}`), { code: 'ESERVFAIL' }); continue; }
        const j = await res.json();
        if (j.Status === 3) throw Object.assign(new Error('NXDOMAIN'), { code: 'ENOTFOUND' });
        if (j.Status !== 0) { lastErr = Object.assign(new Error(`DNS status ${j.Status}`), { code: 'ESERVFAIL' }); continue; }
        const rows = (j.Answer || []).filter((a) => a.type === RR[type]).map((a) => String(a.data || ''));
        if (!rows.length) throw Object.assign(new Error('no records'), { code: 'ENODATA' });
        return rows;
      } catch (e) {
        if (NO_RECORD_CODES.has(e?.code)) throw e;
        lastErr = e?.code ? e : Object.assign(new Error(e?.message || 'DNS unreachable'), { code: 'ECONNREFUSED' });
      }
    }
    throw lastErr || Object.assign(new Error('DNS unreachable'), { code: 'ECONNREFUSED' });
  }
  const unq = (s) => s.replace(/^"|"$/g, '').replace(/" "/g, '');
  return {
    resolve4: (n) => ask(n, 'A'),
    resolveCname: async (n) => (await ask(n, 'CNAME')).map((c) => c.replace(/\.$/, '')),
    resolveTxt: async (n) => (await ask(n, 'TXT')).map((t) => [unq(t)]),
    resolveMx: async (n) => (await ask(n, 'MX')).map((m) => { const [pri, ex] = m.split(/\s+/); return { priority: Number(pri), exchange: String(ex || '').replace(/\.$/, '') }; }),
  };
}

export async function readDns(domain, { resolver = dohResolver(), dkimSelectors = DKIM_SELECTORS } = {}) {
  const host = hostOf(domain).replace(/^www\./, '');
  const [apexA, wwwA, wwwCname, apexTxt, dmarcTxt, mx] = await Promise.all([
    safe(() => resolver.resolve4(host)),
    safe(() => resolver.resolve4(`www.${host}`)),
    safe(() => resolver.resolveCname(`www.${host}`)),
    safe(() => resolver.resolveTxt(host)),
    safe(() => resolver.resolveTxt(`_dmarc.${host}`)),
    safe(() => resolver.resolveMx(host)),
  ]);
  // A DKIM key is a published public key; "p=" left empty is a revoked key
  // (a domain that sends no mail publishes that on purpose). A domain that
  // answers EVERY name (a wildcard) cannot be read by name at all, so one
  // made-up selector is asked first.
  const keyIn = (txts) => txts.some((t) => /v=DKIM1/i.test(t) && /(^|;)\s*p=[A-Za-z0-9+/=]{20,}/.test(t));
  const emptyIn = (txts) => txts.some((t) => /v=DKIM1/i.test(t) && /(^|;)\s*p=\s*(;|$)/.test(t));
  const probe = await safe(() => resolver.resolveTxt(`ia-probe-${Math.random().toString(36).slice(2, 10)}._domainkey.${host}`));
  const dkimWildcard = probe.ok && keyIn(flatTxt(probe.value));
  const dkim = [];
  let dkimEmpty = probe.ok && emptyIn(flatTxt(probe.value));
  if (!dkimWildcard) {
    for (const sel of dkimSelectors) {
      const r = await safe(() => resolver.resolveTxt(`${sel}._domainkey.${host}`));
      const txts = r.ok ? flatTxt(r.value) : [];
      if (keyIn(txts)) { dkim.push(sel); continue; }
      if (emptyIn(txts)) { dkimEmpty = true; continue; }
      const c = await safe(() => resolver.resolveCname(`${sel}._domainkey.${host}`));
      if (c.ok && c.value?.length) dkim.push(sel);
    }
  }
  // DNS could not be asked at all: nothing may be concluded (never "your domain points nowhere").
  const asked = [apexA, wwwA, apexTxt, dmarcTxt, mx];
  const unreachable = asked.every((r) => !r.ok && !NO_RECORD_CODES.has(r.code));
  return {
    host,
    unreachable,
    apexA: apexA.ok ? apexA.value : [],
    apexError: apexA.ok ? null : apexA.code,
    wwwA: wwwA.ok ? wwwA.value : [],
    wwwCname: wwwCname.ok ? wwwCname.value : [],
    txt: apexTxt.ok ? flatTxt(apexTxt.value) : [],
    dmarc: dmarcTxt.ok ? flatTxt(dmarcTxt.value) : [],
    mx: mx.ok ? (mx.value || []).map((m) => m.exchange) : [],
    dkimSelectors: dkim,
    dkimWildcard,
    dkimEmpty: dkim.length === 0 && dkimEmpty,
  };
}

/**
 * The verdicts, in plain words. `expected` is where the website should point:
 * the host's addresses and/or the host names a www CNAME may point at. With
 * nothing expected, the website rows say what they found and are 'unknown'.
 *
 * @param {object} rec  readDns()'s answer
 * @param {{ips?: string[], cnameSuffixes?: string[], sendingDomain?: string|null, managed?: boolean}} expected
 * @returns {{website: object[], email: object[], problems: number}}
 */
export function judgeDns(rec, expected = {}) {
  const ips = (expected.ips || []).map(String);
  const suffixes = (expected.cnameSuffixes || []).map((s) => String(s).toLowerCase().replace(/^\./, ''));
  const website = [];
  const email = [];
  if (rec.unreachable) {
    const text = 'DNS could not be read just now. We try again tomorrow, or press Check now.';
    return {
      website: [{ id: 'apex', record: `A ${rec.host}`, state: 'unknown', found: [], text }, { id: 'www', record: `www.${rec.host}`, state: 'unknown', found: [], text }],
      email: ['spf', 'dkim', 'dmarc'].map((id) => ({ id, record: id.toUpperCase(), state: 'unknown', found: [], text })),
      problems: 0,
      unreadable: true,
    };
  }

  // The domain itself.
  if (!rec.apexA.length) {
    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'fail', found: [], text: 'Your domain does not point at any server, so the website cannot load.' });
  } else if (!ips.length) {
    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'unknown', found: rec.apexA, text: `Your domain points at ${rec.apexA.join(', ')}. We could not confirm that is your website's server.` });
  } else if (rec.apexA.every((ip) => ips.includes(ip))) {
    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'ok', found: rec.apexA, text: 'Your domain points at your website.' });
  } else {
    website.push({ id: 'apex', record: `A ${rec.host}`, state: 'fail', found: rec.apexA, want: ips, text: `Your domain points at ${rec.apexA.join(', ')}, not at your website's server (${ips.join(', ')}).` });
  }

  // www.
  const cname = (rec.wwwCname[0] || '').toLowerCase().replace(/\.$/, '');
  if (!cname && !rec.wwwA.length) {
    website.push({ id: 'www', record: `www.${rec.host}`, state: 'warn', found: [], text: `www.${rec.host} does not point anywhere, so visitors who type www see an error.` });
  } else if (cname) {
    const okName = cname === rec.host || suffixes.some((s) => cname === s || cname.endsWith(`.${s}`));
    website.push({ id: 'www', record: `CNAME www.${rec.host}`, state: okName ? 'ok' : (suffixes.length ? 'fail' : 'unknown'), found: [cname], text: okName ? `www.${rec.host} points at your website.` : `www.${rec.host} points at ${cname}.` });
  } else {
    const okIp = ips.length && rec.wwwA.every((ip) => ips.includes(ip));
    website.push({ id: 'www', record: `A www.${rec.host}`, state: okIp ? 'ok' : (ips.length ? 'fail' : 'unknown'), found: rec.wwwA, text: okIp ? `www.${rec.host} points at your website.` : `www.${rec.host} points at ${rec.wwwA.join(', ')}.` });
  }

  // Email: SPF, DKIM, DMARC for the domain mail is sent from.
  const spf = rec.txt.filter((t) => /^v=spf1\b/i.test(t.trim()));
  if (!spf.length) email.push({ id: 'spf', record: `TXT ${rec.host} (SPF)`, state: 'fail', found: [], text: 'No SPF record: mail sent from your domain is more likely to land in spam.' });
  else if (spf.length > 1) email.push({ id: 'spf', record: `TXT ${rec.host} (SPF)`, state: 'fail', found: spf, text: 'There are two SPF records. Mail servers ignore both; they must be merged into one.' });
  else if (/\+all\b/i.test(spf[0])) email.push({ id: 'spf', record: `TXT ${rec.host} (SPF)`, state: 'warn', found: spf, text: 'The SPF record lets any server send as you (+all). It should end in ~all or -all.' });
  else email.push({ id: 'spf', record: `TXT ${rec.host} (SPF)`, state: 'ok', found: spf, text: 'SPF is set.' });

  if (rec.dkimWildcard) email.push({ id: 'dkim', record: 'DKIM', state: 'unknown', found: [], text: 'This domain answers every DKIM name with a key, so we cannot confirm which one your mail uses.' });
  else if (rec.dkimSelectors.length) email.push({ id: 'dkim', record: `DKIM (${rec.dkimSelectors.join(', ')})`, state: 'ok', found: rec.dkimSelectors, text: 'DKIM signing is set up.' });
  else if (rec.dkimEmpty) email.push({ id: 'dkim', record: 'DKIM', state: 'warn', found: [], text: 'The DKIM records are published empty, so mail from this domain is not signed. That is right only for a domain that sends no mail.' });
  else email.push({ id: 'dkim', record: 'DKIM', state: 'warn', found: [], text: 'We found no DKIM record under the usual names. If your mail provider signs your mail, it may use a name we do not check.' });

  const dmarc = rec.dmarc.filter((t) => /^v=DMARC1\b/i.test(t.trim()));
  if (!dmarc.length) email.push({ id: 'dmarc', record: `TXT _dmarc.${rec.host}`, state: 'fail', found: [], text: 'No DMARC record: anyone can send mail that claims to be from your domain.' });
  else if (/\bp=none\b/i.test(dmarc[0])) email.push({ id: 'dmarc', record: `TXT _dmarc.${rec.host}`, state: 'warn', found: dmarc, text: 'DMARC is only watching (p=none). Once your mail checks out, it should be set to quarantine.' });
  else email.push({ id: 'dmarc', record: `TXT _dmarc.${rec.host}`, state: 'ok', found: dmarc, text: 'DMARC is set.' });

  const problems = [...website, ...email].filter((r) => r.state === 'fail').length;
  return { website, email, problems };
}

/**
 * Which records in the domain's list WE manage (shown locked on Domain & DNS):
 * the website's A and www records, and the mail-authentication records.
 */
export function isManagedRecord(rec, host) {
  const type = String(rec?.type || '').toUpperCase();
  const name = String(rec?.name || '').toLowerCase().replace(/\.$/, '');
  const h = String(host || '').toLowerCase();
  const apex = name === '@' || name === '' || name === h;
  const www = name === 'www' || name === `www.${h}`;
  const content = String(rec?.content || rec?.value || '').toLowerCase();
  if ((type === 'A' || type === 'AAAA' || type === 'ALIAS') && (apex || www)) return true;
  if (type === 'CNAME' && www) return true;
  if (type === 'TXT' && apex && /^"?v=spf1/.test(content)) return true;
  if (name.startsWith('_dmarc')) return true;
  if (name.includes('._domainkey')) return true;
  return false;
}

/* ── Uptime this month ──────────────────────────────────────────────────── */

/**
 * Uptime as a percentage of checks that were up. null with no checks.
 * @param {{up:boolean|number}[]} rows
 */
export function uptimePercent(rows) {
  if (!rows?.length) return null;
  const up = rows.filter((r) => r.up === true || r.up === 1).length;
  return Math.round((up / rows.length) * 10000) / 100;
}

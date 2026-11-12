// lib/siteMigration/fetcher.js — reading the website being brought over.
//
// What may be read: only the website's own address (www or not), over https,
// and the pictures and stylesheets it uses on its own host or WordPress's own
// picture service. Every address is checked again after each redirect, and a
// name that resolves to a private or local network address is refused, so an
// address typed by someone can never make the platform read inside a network.
// Development only (SITE_MIGRATION_ALLOW_LOOPBACK=true): a loopback host over
// http (the dev WordPress container).
//
// Reading is polite: one request at a time per run, a short pause between
// pages, a size cap per answer and a time limit per request. Nothing is ever
// sent except GET.

import dns from 'node:dns/promises';
import net from 'node:net';
import { isLoopbackHost } from '../pluginClient.js';

export const UA = 'ARION-site-move/1.0';
export const MAX_PAGE_BYTES = 6 * 1024 * 1024;
export const MAX_CSS_BYTES = 3 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });

export const bareHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');

/** Is this IP one the platform must never call (private, loopback, link-local, metadata)? */
export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::1' || x === '::') return true;
    if (x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80')) return true;
    const v4 = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    return v4 ? isPrivateIp(v4[1]) : false;
  }
  return true;
}

/**
 * The address to read a website from, checked: the website's own domain (with
 * or without www) over https. Returns { origin, host }.
 * site: the arion.site row (domain); address: what the owner typed (optional).
 */
export function checkAddress(site, address, env = process.env) {
  const own = bareHost(String(site?.domain || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  const raw = String(address || '').trim() || (own ? `https://${own}` : '');
  if (!raw) throw fail('NO_ADDRESS', 'Enter the address of the website you want to bring over, like https://yourwebsite.com');
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { throw fail('BAD_ADDRESS', 'That address could not be read. It looks like https://yourwebsite.com'); }
  if (u.username || u.password) throw fail('BAD_ADDRESS', 'That address could not be read. It looks like https://yourwebsite.com');
  const host = u.host.toLowerCase();
  if (isLoopbackHost(host)) {
    if (env.SITE_MIGRATION_ALLOW_LOOPBACK === 'true' && (!own || bareHost(host) === own)) return { origin: `${u.protocol}//${host}`, host };
    throw fail('ADDRESS_NOT_ALLOWED', 'That address is not a public website.');
  }
  if (!own) throw fail('NO_DOMAIN', 'This website has no address yet. Add its domain first, then bring the current site over from it.');
  if (bareHost(host) !== own) throw fail('ADDRESS_NOT_ALLOWED', `A website can be brought over from its own address only (${own}).`);
  return { origin: `https://${host}`, host };
}

/** May this address be read during this run (its site, or WordPress's picture service)? */
export function sameSite(url, origin, { pictures = false } = {}) {
  let u; let o;
  try { u = new URL(url); o = new URL(origin); } catch { return false; }
  if (bareHost(u.hostname) === bareHost(o.hostname) && (u.port || '') === (o.port || '')) return u.protocol === 'https:' || u.protocol === o.protocol;
  if (pictures && u.protocol === 'https:' && /^i[0-3]\.wp\.com$/i.test(u.hostname)) return true;
  return false;
}

/** Throws when a host's name resolves to a private address (dev loopback aside). */
export async function guardHost(hostname, env = process.env, lookup = dns.lookup) {
  if (isLoopbackHost(hostname)) {
    if (env.SITE_MIGRATION_ALLOW_LOOPBACK === 'true') return;
    throw fail('ADDRESS_NOT_ALLOWED', 'That address is not a public website.');
  }
  const h = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) { if (isPrivateIp(h)) throw fail('ADDRESS_NOT_ALLOWED', 'That address is not a public website.'); return; }
  let addrs;
  try { addrs = await lookup(h, { all: true }); } catch { throw fail('NOT_FOUND', `${hostname} could not be found. Check the address.`, 502); }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw fail('ADDRESS_NOT_ALLOWED', 'That address is not a public website.');
}

/**
 * GET one address the run may read. Follows up to MAX_REDIRECTS redirects,
 * each checked. Returns { status, url (final), type, text?, bytes? } or
 * { status: 0, error } when it did not answer. Never throws for a bad page.
 * allow(url) decides which addresses this read may reach.
 */
export async function getUrl(url, { allow, as = 'text', maxBytes = MAX_PAGE_BYTES, timeoutMs = 20_000, accept = '*/*', fetchImpl = fetch, env = process.env, lookup } = {}) {
  let cur = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allow(cur)) return { status: 0, url: cur, error: 'not this website' };
    let u;
    try { u = new URL(cur); } catch { return { status: 0, url: cur, error: 'bad address' }; }
    try { await guardHost(u.hostname, env, lookup); } catch (e) { return { status: 0, url: cur, error: e.message }; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(cur, { method: 'GET', redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept } });
    } catch (e) {
      clearTimeout(timer);
      return { status: 0, url: cur, error: e.name === 'AbortError' ? 'it took too long' : 'no answer' };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      clearTimeout(timer);
      try { cur = new URL(res.headers.get('location'), cur).href; } catch { return { status: res.status, url: cur, error: 'bad redirect' }; }
      continue;
    }
    try {
      const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const declared = Number(res.headers.get('content-length'));
      if (declared > maxBytes) return { status: res.status, url: cur, type, error: 'too large' };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) return { status: res.status, url: cur, type, error: 'too large' };
      const headers = { wpTotal: res.headers.get('x-wp-total'), wpTotalPages: res.headers.get('x-wp-totalpages') };
      return as === 'bytes' ? { status: res.status, url: cur, type, headers, bytes: buf } : { status: res.status, url: cur, type, headers, text: buf.toString('utf8') };
    } catch (e) {
      return { status: 0, url: cur, error: e.name === 'AbortError' ? 'it took too long' : 'no answer' };
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: 0, url: cur, error: 'too many redirects' };
}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export default { UA, checkAddress, sameSite, guardHost, getUrl, isPrivateIp, bareHost, pause, MAX_PAGE_BYTES, MAX_CSS_BYTES };

/**
 * lib/websiteBuilder/staticHost.js — a new website's host, set up by the
 * build itself (AI website in minutes, 6 Nov 2026): what IA did by hand with
 * scripts/site-publish-target.mjs, as code the build runs, so the free
 * address (and later the domain) publish without IA running a script.
 *
 *   the free address   <label>.idasites.com (10 Nov 2026: free sites live on a
 *                      separate domain from the brand's, so a bad free site can
 *                      never get a brand domain blocklisted; the address rules
 *                      are lib/freeSites/rules.js). Before: <label>.ia-dm.com
 *                      (Brandon approved it with the mockup:
 *                      "Until a domain is connected, the new site shows on a
 *                      free address"), the label kept on arion.site.free_address
 *                      (unique).
 *   the host           development: the folder target (lib/sitePublish/targets/
 *                      folder.js), opened on the Portal's dev publish server
 *                      (127.0.0.1:5190/__site/<folder>);
 *                      production: the SFTP target on IA's static host, from
 *                      the ARION_FREE_SITE_* settings (host, port, user, the
 *                      key as a kv: reference, the folder and address patterns
 *                      with {label}). Without them the step says so plainly
 *                      and nothing is half made.
 *   forms              a static site's forms post to our public route with the
 *                      site's token, minted here when the site has none (as
 *                      the script did).
 *   the type           publish_mode = static.
 */

import crypto from 'node:crypto';
import sql from 'mssql';
import { upsertTarget, setPublishMode } from '../sitePublish/store.js';
import { generateSiteToken, hashSiteToken } from '../siteToken.js';
import { forStore as sealSiteSecret, hasSiteToken } from '../siteSecretsAtRest.js';
import { slugify } from './studioAdapter.js';
import { isLocalDatabase } from './aiDevStub.js';
import { BRAND } from "../brand.js";
import { FREE_SITES_DOMAIN, freeSitesDomain, labelProblem as freeLabelProblem, repairLabel, RESERVED_WORDS } from '../freeSites/rules.js';

export const FREE_DOMAIN_DEFAULT = FREE_SITES_DOMAIN;
/** Labels IDA keeps for itself (lib/freeSites/rules.js RESERVED_WORDS). */
export const RESERVED_LABELS = RESERVED_WORDS;

export function freeDomain(env = process.env) {
  return freeSitesDomain(env);
}

/**
 * A label from a business name ("Summit Lawn & Landscape" -> "summitlawnlandscape"), 3-40 letters and digits.
 * A name that makes a refused label (a reserved word, another company's name, a swear word) is repaired, never
 * refused: "Book" -> "booksite", anything else -> "site" + a short part made from the name. Pure.
 */
export function freeLabelFor(name) {
  const l = slugify(name).replace(/-/g, '').slice(0, 40);
  return repairLabel(l, crypto.createHash('sha256').update(String(name || '')).digest('hex').slice(0, 6));
}

/** Is this a label we can give? The sentence, or null. Pure. */
export function labelProblem(label) {
  return freeLabelProblem(label);
}

/** Is the label free (or already this site's)? */
export async function labelTaken(pool, label, siteId) {
  const r = await pool.request()
    .input('label', sql.NVarChar(63), label)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT TOP 1 site_id FROM arion.site WHERE free_address = @label AND site_id <> @siteId');
  return !!r.recordset[0];
}

/** The first free label from a wanted one (wanted, wanted2, wanted3 ...). */
export async function firstFreeLabel(pool, wanted, siteId) {
  for (let i = 1; i < 50; i++) {
    const l = i === 1 ? wanted : `${wanted.slice(0, 38)}${i}`;
    if (!(await labelTaken(pool, l, siteId))) return l;
  }
  return `${wanted.slice(0, 30)}${crypto.randomBytes(3).toString('hex')}`;
}

/** Where a label publishes. Pure: settings in, a target out (or the reason there is none). */
export function freeTargetFor(label, env = process.env) {
  const dev = String(env.NODE_ENV || '').toLowerCase() !== 'production' && isLocalDatabase(env);
  if (dev) {
    const base = String(env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');
    const folder = `ai-${label}`;
    return { kind: 'folder', rootPath: folder, publicUrl: `${base}/__site/${folder}`, address: `${label}.${freeDomain(env)}` };
  }
  const host = env.ARION_FREE_SITE_SFTP_HOST;
  const user = env.ARION_FREE_SITE_SFTP_USER;
  const secretRef = env.ARION_FREE_SITE_SFTP_SECRET;
  // The folder is the one Hostinger makes for the label's subdomain (setUpFreeAddress); ARION_FREE_SITE_ROOT
  // ({label} filled in) is only the expected shape, kept for a host set up by hand.
  const root = env.ARION_FREE_SITE_ROOT || null;
  if (!host || !user || !secretRef) {
    return { problem: `The free address host is not set up on this server yet (ARION_FREE_SITE_SFTP_HOST, _USER and _SECRET). ${BRAND.platformName} sets it once.` };
  }
  if (!/^(kv|env):[A-Za-z0-9_-]+$/.test(secretRef)) return { problem: 'ARION_FREE_SITE_SFTP_SECRET must be a reference (kv:<name>), never the key.' };
  const urlPattern = env.ARION_FREE_SITE_URL || `https://{label}.${freeDomain(env)}/`;
  return {
    kind: 'sftp', host, port: Number(env.ARION_FREE_SITE_SFTP_PORT || 22), username: user, secretRef,
    rootPath: root ? root.replace(/\{label\}/g, label) : null, publicUrl: urlPattern.replace(/\{label\}/g, label),
    address: `${label}.${freeDomain(env)}`,
  };
}

/** A static site's forms need the site's token (lib/siteToken.js); one is made when it has none. */
async function ensureFormToken(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query('SELECT site_token_raw FROM arion.site WHERE site_id = @siteId');
  if (r.recordset[0] && !hasSiteToken(r.recordset[0])) {
    const raw = generateSiteToken();
    await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('raw', sql.NVarChar(512), sealSiteSecret(raw)).input('hash', sql.NVarChar(64), hashSiteToken(raw))
      .query('UPDATE arion.site SET site_token_raw = @raw, site_token_hash = @hash, site_token_last_rotated = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND site_token_raw IS NULL');
    return true;
  }
  return false;
}

/* ── The free address on IA's Hostinger (idasites.com) ─────────────────────────
 * 16 Nov 2026 (scopes-and-research/SCOPE_FREE_SITES_HOSTING_2026-11-11.md "Set up, 16 Nov"):
 * idasites.com is a website on IA's hosting order with a wildcard * A record, but
 * Cloud plans have no wildcard certificate, so an address with no subdomain made
 * answers 403 over http and a TLS error over https. Every free website therefore
 * gets its own subdomain, made with the same call Create staging uses
 * (lib/sitePublish/stagingHost.js): POST .../websites/idasites.com/subdomains
 * { subdomain: <label>, directory: <folder> }. Hostinger then issues the
 * subdomain's certificate by itself (proven: listed at 19 s, https at 51 s); when
 * it has not started, ssl/setup asks for it once. Removing it (removeFreeAddress)
 * deletes the subdomain AND the <label> A / AAAA records Hostinger leaves in the
 * zone. Development never calls Hostinger: the folder target is used there.
 *
 * Settings (app-arion-api-prod):
 *   ARION_FREE_SITE_HOSTINGER_USER  the hosting account user (else read from Hostinger's website list)
 *   ARION_FREE_SITE_DIRECTORY       the folder under idasites.com's public_html, {label} filled in
 *                                   (default {label}, as the 16 Nov proof made it)
 */
export const FREE_DIRECTORY_DEFAULT = '{label}';

function subRows(r) {
  const d = r?.data;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.data)) return d.data;
  return [];
}
function hostingerSaid(r) {
  if (!r) return 'no answer';
  try {
    const b = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
    if (b?.message) return String(b.message);
  } catch { /* not JSON */ }
  return String(r.error || 'no answer');
}
const sslState = (r) => (r?.ok ? String(r.data?.data?.status || r.data?.status || '') : '');

export const freeHostDeps = {
  hostinger: {
    findWebsite: async (d) => (await import('../hostinger.js')).findHostingWebsite(d),
    listSubdomains: async (u, d) => (await import('../hostinger.js')).listWebsiteSubdomains(u, d),
    createSubdomain: async (u, d, p, o) => (await import('../hostinger.js')).createWebsiteSubdomain(u, d, p, o),
    deleteSubdomain: async (u, d, p) => (await import('../hostinger.js')).deleteWebsiteSubdomain(u, d, p),
    sslStatus: async (u, d) => (await import('../hostinger.js')).getWebsiteSslStatus(u, d),
    sslSetup: async (u, d) => (await import('../hostinger.js')).installWebsiteSsl(u, d),
    zone: async (d) => (await import('../hostinger.js')).getDnsRecords(d),
    deleteRecords: async (d, recs) => (await import('../hostinger.js')).deleteDnsRecords(d, recs),
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  /** How long to wait for Hostinger to list a subdomain it accepted (it took 19 s on 16 Nov). */
  listWaits: [0, 4000, 6000, 6000, 8000, 8000, 10000],
  /** How long to wait for the certificate (active 25 s after the listing on 16 Nov). */
  sslWaits: [0, 10000, 10000, 15000, 15000, 20000],
};

export class FreeAddressError extends Error {
  constructor(message, code, made = []) { super(message); this.code = code; this.made = made; }
}

/** The hosting account user idasites.com lives on. */
async function freeHostingUser(env, deps) {
  if (env.ARION_FREE_SITE_HOSTINGER_USER) return String(env.ARION_FREE_SITE_HOSTINGER_USER);
  const domain = freeDomain(env);
  const r = await deps.hostinger.findWebsite(domain);
  if (!r?.ok) throw new FreeAddressError(`The hosting did not answer when asked about ${domain}: ${hostingerSaid(r)}. Nothing was made. Try again in a minute.`, 'HOSTINGER_UNAVAILABLE');
  const w = subRows(r).find((x) => String(x.domain || '').toLowerCase() === domain);
  if (!w?.username) throw new FreeAddressError(`${domain} is not a website on our hosting yet, so free addresses cannot be made.`, 'FREE_HOST_NOT_SET');
  return String(w.username);
}

/** The folder a label's subdomain uses, under idasites.com's public_html. Pure. */
export function freeDirectoryFor(label, env = process.env) {
  const pattern = String(env.ARION_FREE_SITE_DIRECTORY || FREE_DIRECTORY_DEFAULT);
  const dir = pattern.replace(/\{label\}/g, label).replace(/^\/+|\/+$/g, '');
  return /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(dir) ? dir : label;
}

/**
 * Make <label>.idasites.com on IA's hosting and wait for its certificate.
 * @returns {{ username, root, https: 'on'|'starting'|'off', made: boolean }}
 */
export async function makeFreeSubdomain(label, { env = process.env } = {}, deps = freeHostDeps) {
  const h = deps.hostinger;
  const domain = freeDomain(env);
  const host = `${label}.${domain}`;
  const directory = freeDirectoryFor(label, env);
  const username = await freeHostingUser(env, deps);
  const find = (r) => subRows(r).find((x) => String(x.domain || '').toLowerCase() === host);
  const before = await h.listSubdomains(username, domain);
  if (!before?.ok) throw new FreeAddressError(`The hosting did not answer when asked about ${host}: ${hostingerSaid(before)}. Nothing was made. Try again in a minute.`, 'HOSTINGER_UNAVAILABLE');
  let sub = find(before);
  let made = false;
  if (sub) {
    // Already there (a Retry, or a site that got its address before): used only when it is the folder we make.
    const r0 = String(sub.root_directory || '').replace(/\/+$/, '');
    if (!r0.endsWith(`/public_html/${directory}`)) {
      throw new FreeAddressError(`${host} is already on our hosting in another folder, so it is not used. Nothing was changed. Pick another address.`, 'ADDRESS_IN_USE');
    }
  } else {
    const c = await h.createSubdomain(username, domain, label, { directory });
    if (!c?.ok) throw new FreeAddressError(`The hosting did not make ${host}: ${hostingerSaid(c)}. Nothing was made. Try again in a minute.`, 'SUBDOMAIN_NOT_MADE');
    made = true;
    for (const ms of deps.listWaits) {
      if (ms) await deps.sleep(ms);
      const r = await h.listSubdomains(username, domain);
      sub = r?.ok ? find(r) : null;
      if (sub) break;
    }
    if (!sub) throw new FreeAddressError(`The hosting accepted ${host} but has not finished making it. Try again in a minute: it carries on from there.`, 'SUBDOMAIN_PENDING', [host]);
  }
  const root = String(sub.root_directory || '').replace(/\/+$/, '');
  if (!root || !root.endsWith(`/public_html/${directory}`) || !root.includes(`/domains/${domain}/`)) {
    throw new FreeAddressError(`The hosting made ${host} in a folder we did not ask for (${root || 'none'}), so nothing is published there.`, 'SUBDOMAIN_FOLDER', made ? [host] : []);
  }
  // The certificate: Hostinger starts it by itself; ask once when it has not.
  let https = 'off';
  let asked = false;
  for (const ms of deps.sslWaits) {
    if (ms) await deps.sleep(ms);
    const st = sslState(await h.sslStatus(username, host));
    if (st === 'active') { https = 'on'; break; }
    if (st === 'installing' || st === 'waiting_for_retry') { https = 'starting'; continue; }
    if (!asked && ms) {
      asked = true;
      const s = await h.sslSetup(username, host);
      https = s?.ok ? 'starting' : 'off';
    }
  }
  return { username, root, https, made };
}

/**
 * Take a free website's address off IA's hosting: the subdomain, then the DNS
 * records named exactly <label> that Hostinger leaves behind (A + AAAA, seen 16 Nov
 * 2026). The wildcard * record and every other record are never touched. Files in
 * the folder are not deleted here (the site's releases are kept in our store).
 * @returns {{ removed: boolean, records: Array<{name,type}>, problems: string[] }}
 */
export async function removeFreeAddress(label, { env = process.env } = {}, deps = freeHostDeps) {
  const l = String(label || '').toLowerCase();
  if (!LABEL_SHAPE.test(l)) throw new FreeAddressError('That is not a free address.', 'VALIDATION_ERROR');
  const h = deps.hostinger;
  const domain = freeDomain(env);
  const host = `${l}.${domain}`;
  const problems = [];
  const username = await freeHostingUser(env, deps);
  const list = await h.listSubdomains(username, domain);
  if (!list?.ok) throw new FreeAddressError(`The hosting did not answer when asked about ${host}: ${hostingerSaid(list)}. Nothing was removed.`, 'HOSTINGER_UNAVAILABLE');
  let removed = false;
  if (subRows(list).some((x) => String(x.domain || '').toLowerCase() === host)) {
    const d = await h.deleteSubdomain(username, domain, l);
    if (!d?.ok) throw new FreeAddressError(`The hosting did not remove ${host}: ${hostingerSaid(d)}. Nothing was removed.`, 'SUBDOMAIN_NOT_REMOVED');
    removed = true;
  }
  const z = await h.zone(domain);
  const rows = Array.isArray(z?.data) ? z.data : Array.isArray(z?.data?.data) ? z.data.data : [];
  const records = rows.filter((r) => String(r?.name || '').toLowerCase() === l).map((r) => ({ name: r.name, type: r.type }));
  if (records.length) {
    const d = await h.deleteRecords(domain, records);
    if (!d?.ok) problems.push(`the DNS records named ${l} are still in the ${domain} zone (${hostingerSaid(d)})`);
  }
  if (!z?.ok) problems.push(`the ${domain} zone could not be read, so records named ${l} may still be there`);
  return { removed, records, problems };
}
const LABEL_SHAPE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const hostDeps = { upsertTarget, setPublishMode, ensureFormToken, makeSubdomain: (label, o) => makeFreeSubdomain(label, o), removeSubdomain: (label, o) => removeFreeAddress(label, o) };

/**
 * Give the site its free address and the host behind it. On production the
 * <label>.idasites.com subdomain is made on IA's hosting first (with its
 * certificate), so the target is the folder Hostinger says it made.
 * @returns {{ label, address, url, kind, note, https? }}
 */
export async function setUpFreeAddress(pool, site, { wanted, siteType = 'static', env = process.env } = {}, deps = hostDeps) {
  const want = labelProblem(wanted) ? freeLabelFor(wanted || site.domain || 'site') : wanted;
  const label = await firstFreeLabel(pool, want, site.site_id);
  await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).input('label', sql.NVarChar(63), label)
    .query('UPDATE arion.site SET free_address = @label, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId');
  if (siteType === 'wordpress') {
    // A WordPress site publishes through its own plugin (the target is the website); the address is its host's.
    await deps.setPublishMode(pool, site.site_id, 'wordpress');
    return { label, address: `${label}.${freeDomain(env)}`, url: null, kind: 'wordpress', note: `${label}.${freeDomain(env)}` };
  }
  const t = freeTargetFor(label, env);
  if (t.problem) throw Object.assign(new Error(t.problem), { code: 'FREE_HOST_NOT_SET' });
  let rootPath = t.rootPath;
  let https = null;
  let sub = null;
  if (t.kind === 'sftp') {
    sub = await deps.makeSubdomain(label, { env });
    rootPath = sub.root;
    https = sub.https;
  }
  try {
    await deps.upsertTarget(pool, { siteId: site.site_id, env: 'production', kind: t.kind, host: t.host || null, port: t.port || null, username: t.username || null, secretRef: t.secretRef || null, rootPath, publicUrl: t.publicUrl, switchMode: 'swap' });
  } catch (e) {
    // Nothing half made: the subdomain this run made comes off again.
    if (sub?.made) await deps.removeSubdomain(label, { env }).catch(() => null);
    throw e;
  }
  await deps.setPublishMode(pool, site.site_id, 'static');
  await deps.ensureFormToken(pool, site.site_id);
  return { label, address: t.address, url: t.publicUrl, kind: t.kind, note: t.address, ...(https ? { https } : {}) };
}

/**
 * IA's own Hostinger account over SFTP: host, port and user from the
 * ARION_STATIC_SFTP_* settings, else the Key Vault entries the WordPress
 * pipeline already uses (ARION-HOSTINGER-SSH-HOST / -PORT / -USER); the key is
 * only ever a reference (kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM).
 */
export async function iaStaticHost(env = process.env, readSecret = null) {
  const secretRef = env.ARION_STATIC_SFTP_SECRET || 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM';
  if (env.ARION_STATIC_SFTP_HOST && env.ARION_STATIC_SFTP_USER) {
    return { host: env.ARION_STATIC_SFTP_HOST, port: Number(env.ARION_STATIC_SFTP_PORT || 22), username: env.ARION_STATIC_SFTP_USER, secretRef };
  }
  const read = readSecret || (async (name) => {
    const { SecretClient } = await import('@azure/keyvault-secrets');
    const { DefaultAzureCredential } = await import('@azure/identity');
    if (!env.KEY_VAULT_URI) throw new Error('KEY_VAULT_URI is not set');
    return (await new SecretClient(env.KEY_VAULT_URI, new DefaultAzureCredential()).getSecret(name)).value;
  });
  const [host, port, username] = await Promise.all(['ARION-HOSTINGER-SSH-HOST', 'ARION-HOSTINGER-SSH-PORT', 'ARION-HOSTINGER-SSH-USER'].map((n) => read(n)));
  if (!host || !username) throw Object.assign(new Error('IA\'s Hostinger SSH host and user are not in Key Vault (ARION-HOSTINGER-SSH-HOST, -USER).'), { code: 'STATIC_HOST_NOT_SET' });
  return { host, port: Number(port || 22), username, secretRef };
}

/** The folder a domain's files live in on a Hostinger account. Pure. */
export function domainRoot(username, domain) {
  return `/home/${username}/domains/${domain}/public_html`;
}

export const domainHostDeps = {
  createWebsite: async (a) => (await import('../hostinger.js')).createWebsite(a),
  iaStaticHost: (env) => iaStaticHost(env),
};

/**
 * A bought domain becomes the site's host (AI website in minutes, step E):
 * a website for the domain on IA's Hostinger hosting order (Hostinger makes
 * its folder, web records and free certificate), the site's production target
 * the domain's folder over SFTP, its address https://<domain>/. Dev: the
 * stand-in folder target.
 */
export async function setUpDomainHost(pool, site, domain, { env = process.env, stubbed = false } = {}, deps = { ...hostDeps, ...domainHostDeps }) {
  const d = String(domain || '').toLowerCase();
  if (stubbed) {
    const base = String(env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');
    const folder = `ai-${d.replace(/[^a-z0-9]+/g, '-')}`;
    await deps.upsertTarget(pool, { siteId: site.site_id, env: 'production', kind: 'folder', rootPath: folder, publicUrl: `${base}/__site/${folder}`, switchMode: 'swap' });
    await deps.setPublishMode(pool, site.site_id, 'static');
    await deps.ensureFormToken(pool, site.site_id);
    return { url: `${base}/__site/${folder}`, address: d, note: `${d} (dev stand-in host)` };
  }
  if (isLocalDatabase(env)) throw Object.assign(new Error('This is a development copy: a real host is never made here (set ARION_HOSTINGER_DEV_STUB=1).'), { code: 'DEV_NO_REAL_HOST' });
  const orderId = Number(env.HOSTINGER_DEFAULT_ORDER_ID || 0);
  if (!orderId) throw Object.assign(new Error('HOSTINGER_DEFAULT_ORDER_ID is not set: the domain cannot be hosted yet.'), { code: 'NOT_CONFIGURED' });
  const made = await deps.createWebsite({ domain: d, orderId, datacenterCode: env.HOSTINGER_DEFAULT_DATACENTER || undefined });
  if (!made?.ok && !String(made?.error || '').includes('Domain already in use')) throw new Error(`Hostinger did not make the website for ${d}: ${made?.error || 'no answer'}`);
  const ia = await deps.iaStaticHost(env);
  const username = made?.data?.username || env.HOSTINGER_DEFAULT_USERNAME || ia.username;
  await deps.upsertTarget(pool, { siteId: site.site_id, env: 'production', kind: 'sftp', host: ia.host, port: ia.port, username, secretRef: ia.secretRef, rootPath: domainRoot(username, d), publicUrl: `https://${d}/`, switchMode: 'swap' });
  await deps.setPublishMode(pool, site.site_id, 'static');
  await deps.ensureFormToken(pool, site.site_id);
  return { url: `https://${d}/`, address: d, note: d };
}

export default { setUpFreeAddress, setUpDomainHost, iaStaticHost, domainRoot, freeLabelFor, labelProblem, freeTargetFor, firstFreeLabel, freeDomain };

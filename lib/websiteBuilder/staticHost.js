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
  const root = env.ARION_FREE_SITE_ROOT;
  if (!host || !user || !secretRef || !root) {
    return { problem: `The free address host is not set up on this server yet (ARION_FREE_SITE_SFTP_HOST, _USER, _SECRET and _ROOT). ${BRAND.platformName} sets it once.` };
  }
  if (!/^(kv|env):[A-Za-z0-9_-]+$/.test(secretRef)) return { problem: 'ARION_FREE_SITE_SFTP_SECRET must be a reference (kv:<name>), never the key.' };
  const urlPattern = env.ARION_FREE_SITE_URL || `https://{label}.${freeDomain(env)}/`;
  return {
    kind: 'sftp', host, port: Number(env.ARION_FREE_SITE_SFTP_PORT || 22), username: user, secretRef,
    rootPath: root.replace(/\{label\}/g, label), publicUrl: urlPattern.replace(/\{label\}/g, label),
    address: `${label}.${freeDomain(env)}`,
  };
}

/** A static site's forms need the site's token (lib/siteToken.js); one is made when it has none. */
async function ensureFormToken(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query('SELECT site_token_raw FROM arion.site WHERE site_id = @siteId');
  if (r.recordset[0] && !r.recordset[0].site_token_raw) {
    const raw = generateSiteToken();
    await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('raw', sql.NVarChar(200), raw).input('hash', sql.NVarChar(64), hashSiteToken(raw))
      .query('UPDATE arion.site SET site_token_raw = @raw, site_token_hash = @hash, site_token_last_rotated = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND site_token_raw IS NULL');
    return true;
  }
  return false;
}

export const hostDeps = { upsertTarget, setPublishMode, ensureFormToken };

/**
 * Give the site its free address and the host behind it.
 * @returns {{ label, address, url, kind, note }}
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
  await deps.upsertTarget(pool, { siteId: site.site_id, env: 'production', kind: t.kind, host: t.host || null, port: t.port || null, username: t.username || null, secretRef: t.secretRef || null, rootPath: t.rootPath, publicUrl: t.publicUrl, switchMode: 'swap' });
  await deps.setPublishMode(pool, site.site_id, 'static');
  await deps.ensureFormToken(pool, site.site_id);
  return { label, address: t.address, url: t.publicUrl, kind: t.kind, note: t.address };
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

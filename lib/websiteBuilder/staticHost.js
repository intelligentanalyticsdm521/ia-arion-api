/**
 * lib/websiteBuilder/staticHost.js — a new website's host, set up by the
 * build itself (AI website in minutes, 6 Nov 2026): what IA did by hand with
 * scripts/site-publish-target.mjs, as code the build runs, so the free
 * address (and later the domain) publish without IA running a script.
 *
 *   the free address   <label>.ia-dm.com (Brandon approved it with the mockup:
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

export const FREE_DOMAIN_DEFAULT = 'ia-dm.com';
/** Labels IA keeps for itself. */
export const RESERVED_LABELS = new Set(['www', 'app', 'api', 'mail', 'send', 'book', 'crew', 'customer', 'portal', 'admin', 'staging', 'dev', 'test', 'ia', 'arion', 'oliver', 'spark', 'stella', 'lumen']);

export function freeDomain(env = process.env) {
  return String(env.ARION_FREE_SITE_DOMAIN || FREE_DOMAIN_DEFAULT).trim().toLowerCase();
}

/** A label from a business name ("Summit Lawn & Landscape" -> "summitlawnlandscape"), 3-40 letters and digits. Pure. */
export function freeLabelFor(name) {
  let l = slugify(name).replace(/-/g, '').slice(0, 40);
  if (l.length < 3) l = `site${l}`;
  if (RESERVED_LABELS.has(l)) l = `${l}site`;
  return l;
}

/** Is this a label we can give? Pure. */
export function labelProblem(label) {
  const l = String(label || '');
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(l)) return 'Use 3 to 40 letters, digits or dashes.';
  if (RESERVED_LABELS.has(l)) return 'That address is kept by Intelligent Analytics.';
  return null;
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
    return { problem: 'The free address host is not set up on this server yet (ARION_FREE_SITE_SFTP_HOST, _USER, _SECRET and _ROOT). Intelligent Analytics sets it once.' };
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

export default { setUpFreeAddress, freeLabelFor, labelProblem, freeTargetFor, firstFreeLabel, freeDomain };

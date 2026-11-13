// lib/sitePublish/stagingHost.js - staging's own address and host, made by
// Create staging (12 Nov 2026, Brandon: "The static sites are easy we can
// easily set up and host the staging static files and then they can preview
// it"; the same day, for Website Studio websites that publish to WordPress:
// "Our website studio is supposed to be designed to publish sites in
// WordPress. I get there are legacy clients but we're migrating them over to
// the new static or new IDA WordPress sites").
//
// Before this, Website > Staging > Create staging only copied the design, and
// publishing staging said "Staging has no host yet" until IA set a staging
// publish target by hand (scripts/site-publish-target.mjs). Now, for ANY
// website built in Website Studio (publish mode static or wordpress), the same
// click also gives staging a STATIC preview next to the live website:
//   address  makes staging.<domain> on the website's own Hostinger hosting,
//            in its own folder (never inside the live website's folder):
//            POST /api/hosting/v1/accounts/{username}/websites/{domain}/subdomains
//            (Hostinger answers "Request accepted"; the list call is read until
//            the subdomain and its root_directory show)
//   host     registers the staging publish target (always sftp or folder, never
//            'wordpress': resolveTarget refuses that under staging):
//              static website     the same SFTP host, user and key reference as production
//              WordPress website  the website as Hostinger lists it
//                                 (GET /api/hosting/v1/websites?domain_filter=) for the
//                                 account user and folder; IA's SSH host and key
//                                 reference (iaStaticHost, as setUpDomainHost uses)
//   https    reads the subdomain's certificate (GET .../websites/{sub}/ssl/status)
//            and asks for one when there is none (POST .../ssl/setup)
// The Portal then publishes the first staging version (transforms.forStaging
// marks every page noindex) and shows the address with Preview and Copy link.
// Push to production is unchanged: production still publishes to its own
// target (the WordPress plugin for a WordPress website, files for a static one).
//
// NOTHING HALF MADE. Every check runs before anything is made (planStagingHost
// only reads). When the address cannot be made, nothing was made. When the
// host cannot be registered, the subdomain this run made is removed again; if
// Hostinger refuses that too, the error says exactly what is left and Retry
// uses it (a subdomain already on the hosting is reused, never made twice).
// HTTPS is the one step that can finish later: the staging address works
// without it, so its failure is reported on the step with Retry, not undone.
//
// A website built inside WordPress itself (not in Website Studio: no design on
// the account) gets no staging; the route says staging is for Website Studio
// websites before this file is asked.
//
// DEVELOPMENT: with the Hostinger stand-in on (lib/hostingerStub.js), or a
// production target that is already the development folder, staging is a
// folder target opened on the Portal's dev publish server; Hostinger is never
// called. A local database without the stand-in is refused, as setUpDomainHost does.

import * as S from './store.js';
import { MANIFEST_FILE } from './manifest.js';
import { modeOf } from './publisher.js';
import { hostingerStubActive } from '../hostingerStub.js';
import { isLocalDatabase } from '../websiteBuilder/aiDevStub.js';

export const STAGING_PREFIX = 'staging';
/** What Website > Staging says to a website not built in Website Studio. */
export const STUDIO_ONLY = 'Staging is for websites built in Website Studio. This website is not built there yet, so it has no staging. Build or save it in Website Studio first (Website, Pages); staging starts as a copy of it.';

/** The steps Create staging reports, in order (the Portal adds publish and share). */
export const STEP_LABELS = Object.freeze({
  copy: 'Copy your website into staging',
  address: 'Make the staging address',
  host: 'Connect staging to your hosting',
  https: 'Turn on HTTPS',
});

export class StagingSetupError extends Error {
  /**
   * @param {string} message  plain words for the owner
   * @param {string} code
   * @param {{ status?: number, steps?: object[], made?: string[] }} [o]
   */
  constructor(message, code, { status = 409, steps = [], made = [] } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.steps = steps;
    this.made = made;
  }
}

const step = (key, status, text) => ({ key, label: STEP_LABELS[key], status, text });

/** The Hostinger folder of a website: /home/<username>/domains/<domain>/public_html. Pure. */
export function hostingerWebsiteOf(rootPath) {
  const m = /^\/home\/([A-Za-z0-9_.-]+)\/domains\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})\/public_html\/?$/.exec(String(rootPath || ''));
  return m ? { username: m[1], domain: m[2].toLowerCase() } : null;
}

/** Is `inner` the folder `outer` or inside it? Pure. */
export function isInside(inner, outer) {
  const a = String(inner || '').replace(/\/+$/, '');
  const b = String(outer || '').replace(/\/+$/, '');
  return !!a && !!b && (a === b || a.startsWith(`${b}/`));
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
}

/** Hostinger's own words from a failed answer, else ours. */
export function hostingerWords(r) {
  if (!r) return 'no answer';
  try {
    const b = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
    if (b?.message) return String(b.message);
  } catch { /* not JSON */ }
  if (r.error === 'HOSTINGER_API_TOKEN not set') return 'the hosting connection is not set up on this server';
  if (r.error === 'circuit_breaker_open') return 'the hosting is not answering right now';
  return String(r.error || 'no answer');
}

// What sits in a staging folder that was already on the hosting.
//   'ours-or-empty'  empty, only Hostinger's placeholder files, or our publish manifest is there
//   'wordpress'      a WordPress install (wp-config.php, wp-admin, wp-content)
//   'other'          files IDA did not put there
//   'unreadable'     the folder could not be listed
const PLACEHOLDERS = new Set(['default.php', '.htaccess', '.well-known', 'cgi-bin']);
export function folderVerdict(names) {
  if (!Array.isArray(names)) return 'unreadable';
  const n = names.map((x) => String(x || '')).filter((x) => x && x !== '.' && x !== '..');
  if (n.includes(MANIFEST_FILE)) return 'ours-or-empty';
  if (n.some((x) => x === 'wp-config.php' || x === 'wp-admin' || x === 'wp-content' || x === 'wp-includes')) return 'wordpress';
  return n.every((x) => PLACEHOLDERS.has(x)) ? 'ours-or-empty' : 'other';
}

function subdomainRows(r) {
  const d = r?.data;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.data)) return d.data;
  return [];
}

export const stagingHostDeps = {
  store: { getTarget: S.getTarget, listTargets: S.listTargets, upsertTarget: S.upsertTarget },
  hostinger: {
    listSubdomains: async (u, d) => (await import('../hostinger.js')).listWebsiteSubdomains(u, d),
    createSubdomain: async (u, d, p) => (await import('../hostinger.js')).createWebsiteSubdomain(u, d, p),
    deleteSubdomain: async (u, d, p) => (await import('../hostinger.js')).deleteWebsiteSubdomain(u, d, p),
    sslStatus: async (u, d) => (await import('../hostinger.js')).getWebsiteSslStatus(u, d),
    sslSetup: async (u, d) => (await import('../hostinger.js')).installWebsiteSsl(u, d),
    findWebsite: async (d) => (await import('../hostinger.js')).findHostingWebsite(d),
  },
  /** IA's Hostinger SSH host, port and key reference (lib/websiteBuilder/staticHost.js). */
  iaHost: async (env) => (await import('../websiteBuilder/staticHost.js')).iaStaticHost(env),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  /** The names in a folder on the host over SFTP (read only), for a subdomain that was already there. */
  inspectFolder: async (connection, root) => {
    const { connectSftp } = await import('./targets/sftp.js');
    const { resolveSecretRef } = await import('./secretRef.js');
    const secret = await resolveSecretRef(connection.secretRef, { env: process.env });
    const { sftp, end } = await connectSftp({ host: connection.host, port: connection.port, username: connection.username, ...secret });
    try { return (await sftp.readdir(root)).map((e) => e.filename); } finally { end(); }
  },
  /** How long to wait for Hostinger to show a subdomain it accepted. */
  waits: [0, 2000, 4000, 6000, 8000],
};

/** A website's domain from its row: no scheme, no www., no path. Pure. */
export function bareDomain(d) {
  const x = String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x) ? x : null;
}

/**
 * What staging can be for this website. Reads only: nothing is made here.
 * Always a static staging; `live` says what the live website publishes as.
 * @returns {Promise<{kind:'static', live:'static'|'wordpress', mode:'stub'|'hostinger', existing, stagingDomain,
 *   username?, domain?, liveRoot?, connection?: {host, port, username, secretRef}, folder?, base?}>}
 */
export async function planStagingHost(pool, site, { env = process.env } = {}, deps = stagingHostDeps) {
  const targets = await deps.store.listTargets(pool, site.site_id);
  const production = targets.find((t) => t.env === 'production') || null;
  const existing = targets.find((t) => t.env === 'staging') || null;
  const staticLive = production && (production.kind === 'sftp' || production.kind === 'folder');
  if (!staticLive && modeOf(site) === 'static') {
    throw new StagingSetupError('This website has no host to publish to yet, so staging has nowhere to go. Publish your website first, then create staging.', 'NO_PRODUCTION_HOST');
  }
  const live = staticLive ? 'static' : 'wordpress';
  const liveDomain = (staticLive && production.kind === 'sftp' ? hostingerWebsiteOf(production.root_path)?.domain : null) || bareDomain(site.domain) || (staticLive ? hostOf(production.public_url) : null);
  const stub = production?.kind === 'folder' || hostingerStubActive(env);
  if (stub) {
    const base = String(env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');
    const from = production?.kind === 'folder' ? String(production.root_path || '') : String(liveDomain || site.site_id);
    const folder = `${from.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'site'}-staging`;
    return { kind: 'static', live, mode: 'stub', existing, folder, base, stagingDomain: liveDomain ? `${STAGING_PREFIX}.${liveDomain}` : 'staging' };
  }
  if (isLocalDatabase(env)) {
    throw new StagingSetupError('This is a development copy: nothing is made on Hostinger here (set ARION_HOSTINGER_DEV_STUB=1 to use the stand-in).', 'DEV_NO_REAL_HOST');
  }
  if (staticLive) {
    const w = hostingerWebsiteOf(production.root_path);
    if (!w) {
      throw new StagingSetupError(`Staging is made on your website's own hosting, and this website publishes somewhere it cannot be added (${production.public_url || 'an outside host'}). Your service provider sets staging up for it.`, 'STAGING_HOST_UNSUPPORTED');
    }
    const username = production.username || w.username;
    return {
      kind: 'static', live, mode: 'hostinger', existing, username, domain: w.domain, stagingDomain: `${STAGING_PREFIX}.${w.domain}`, liveRoot: production.root_path,
      connection: { host: production.host, port: production.port, username: production.username, secretRef: production.secret_ref },
    };
  }
  // A Website Studio website that publishes to WordPress: its staging is a static preview on the same hosting.
  const domain = bareDomain(site.domain);
  if (!domain) throw new StagingSetupError('This website has no domain yet, so staging has no address to go under. Connect a domain first.', 'NO_DOMAIN');
  const found = await deps.hostinger.findWebsite(domain);
  if (!found?.ok) throw new StagingSetupError(`The hosting did not answer when asked about ${domain}: ${hostingerWords(found)}. Nothing was made. Press Retry.`, 'HOSTINGER_UNAVAILABLE', { status: 502 });
  const w = subdomainRows(found).find((x) => bareDomain(x.domain) === domain);
  if (!w?.username) {
    throw new StagingSetupError(`Your website ${domain} is not on our hosting, so staging cannot be added next to it. Your service provider sets staging up for it.`, 'STAGING_HOST_UNSUPPORTED');
  }
  let ia;
  try { ia = await deps.iaHost(env); } catch (e) {
    throw new StagingSetupError(`The connection to our hosting is not set up on this server (${e.message}). Nothing was made.`, 'STATIC_HOST_NOT_SET', { status: 500 });
  }
  return {
    kind: 'static', live, mode: 'hostinger', existing, username: w.username, domain, stagingDomain: `${STAGING_PREFIX}.${domain}`,
    liveRoot: w.root_directory || `/home/${w.username}/domains/${domain}/public_html`,
    connection: { host: ia.host, port: ia.port, username: w.username, secretRef: ia.secretRef },
  };
}

/** Make the address, register the host, turn on HTTPS. Throws StagingSetupError with the steps so far. */
export async function setUpStagingHost(pool, site, plan, deps = stagingHostDeps) {
  if (plan?.kind !== 'static') throw new StagingSetupError(STUDIO_ONLY, 'NOT_STUDIO');
  return plan.mode === 'stub' ? setUpStub(pool, site, plan, deps) : setUpHostinger(pool, site, plan, deps);
}

async function setUpStub(pool, site, plan, deps) {
  const url = plan.existing?.public_url || `${plan.base}/__site/${plan.folder}`;
  const steps = [];
  if (plan.existing) {
    steps.push(step('address', 'done', 'Your staging address was already set up.'));
    steps.push(step('host', 'done', 'Staging was already connected.'));
  } else {
    steps.push(step('address', 'done', `${plan.stagingDomain} (development stand-in: nothing made on the hosting).`));
    await deps.store.upsertTarget(pool, { siteId: site.site_id, env: 'staging', kind: 'folder', rootPath: plan.folder, publicUrl: url, switchMode: 'swap' });
    steps.push(step('host', 'done', 'Staging publishes to a folder on this computer.'));
  }
  steps.push(step('https', 'done', 'Development stand-in: no certificate is needed.'));
  return { steps, address: plan.stagingDomain, url, https: 'stand-in' };
}

async function setUpHostinger(pool, site, plan, deps) {
  const h = deps.hostinger;
  const { username, domain, stagingDomain: sd, liveRoot, connection } = plan;
  const steps = [];
  const fail = (key, message, code, { made = [], status = 502 } = {}) => {
    steps.push(step(key, 'failed', message));
    for (const k of ['address', 'host', 'https']) if (!steps.some((s) => s.key === k)) steps.push(step(k, 'not_started', ''));
    return new StagingSetupError(message, code, { status, steps, made });
  };

  let url = plan.existing?.public_url || `https://${sd}/`;
  if (plan.existing) {
    steps.push(step('address', 'done', `${hostOf(plan.existing.public_url) || sd} was already made.`));
    steps.push(step('host', 'done', 'Staging was already connected to your hosting.'));
  } else {
    const before = await h.listSubdomains(username, domain);
    if (!before?.ok) throw fail('address', `The hosting did not answer when asked about ${sd}: ${hostingerWords(before)}. Nothing was made. Press Retry.`, 'HOSTINGER_UNAVAILABLE');
    const find = (r) => subdomainRows(r).find((x) => String(x.domain || '').toLowerCase() === sd || String(x.subdomain || '').toLowerCase() === STAGING_PREFIX);
    let sub = find(before);
    let made = false;
    if (!sub) {
      const c = await h.createSubdomain(username, domain, STAGING_PREFIX);
      if (!c?.ok) throw fail('address', `The hosting did not make ${sd}: ${hostingerWords(c)}. Nothing was made.`, 'SUBDOMAIN_NOT_MADE');
      made = true;
      for (const ms of deps.waits) {
        if (ms) await deps.sleep(ms);
        const r = await h.listSubdomains(username, domain);
        sub = r?.ok ? find(r) : null;
        if (sub) break;
      }
      if (!sub) throw fail('address', `The hosting accepted ${sd} but has not finished making it. Nothing else was made. Press Retry in a minute: it carries on from there.`, 'SUBDOMAIN_PENDING', { made: [sd] });
    }
    // A staging.<domain> that was ALREADY on the hosting may hold something IDA did not make: on 12 Nov
    // 2026 IA, RII and Midwest Ag each had an old Hostinger WordPress staging copy there (runbook
    // RUNBOOK_SITE_MIGRATION_2026-11-12, step 1.4). Publishing static files on top of it would mix the
    // two, so its folder is read first and anything that is not ours (or not an empty new subdomain)
    // stops here with nothing changed. Fails closed: a folder we cannot read is not used.
    if (!made) {
      const r0 = String(sub.root_directory || '').replace(/\/+$/, '');
      let names = null;
      try { names = r0 ? await deps.inspectFolder(connection, r0) : null; } catch { names = null; }
      const verdict = folderVerdict(names);
      if (verdict !== 'ours-or-empty') {
        throw fail('address', verdict === 'unreadable'
          ? `${sd} is already on your hosting and its folder could not be read, so it is not used for staging. Nothing was changed. Your service provider checks it; then press Create staging again.`
          : `${sd} is already on your hosting and holds a website IDA did not make (${verdict === 'wordpress' ? 'an old WordPress copy' : 'other files'}). Staging files would mix with it, so nothing was changed. Your service provider backs it up and clears it, then press Create staging again.`,
        'SUBDOMAIN_IN_USE');
      }
    }
    // Undo what this run made, saying exactly what is left when Hostinger refuses.
    const undo = async () => {
      if (!made) return [`${sd} was already on your hosting and is left as it was.`];
      const d = await h.deleteSubdomain(username, domain, STAGING_PREFIX);
      return d?.ok ? [] : [`${sd} is still on your hosting (it could not be removed: ${hostingerWords(d)}). Retry uses it.`];
    };
    const root = String(sub.root_directory || '').replace(/\/+$/, '');
    if (!root || isInside(root, liveRoot)) {
      const left = await undo();
      throw fail('address', root
        ? `The hosting put ${sd} inside your live website's folder, where a publish of either one could remove the other's files. ${left.length ? left.join(' ') : 'It was removed again; nothing is left.'} Your service provider sets staging up for this website.`
        : `The hosting made ${sd} but did not say which folder it uses. ${left.length ? left.join(' ') : 'It was removed again; nothing is left.'} Press Retry.`,
      'SUBDOMAIN_FOLDER', { made: left.length ? [sd] : [] });
    }
    steps.push(step('address', 'done', made ? `Made ${sd} on your hosting.` : `${sd} was already on your hosting; it is used for staging.`));
    url = `https://${sd}/`;
    try {
      await deps.store.upsertTarget(pool, {
        siteId: site.site_id, env: 'staging', kind: 'sftp', host: connection.host, port: connection.port,
        username: connection.username, secretRef: connection.secretRef, rootPath: root, publicUrl: url, switchMode: 'swap',
      });
    } catch (e) {
      const left = await undo();
      throw fail('host', `Staging could not be connected to your hosting: ${e.message}. ${left.length ? left.join(' ') : `${sd} was removed again; nothing is left.`}`, 'TARGET_NOT_SAVED', { status: 500, made: left.length ? [sd] : [] });
    }
    steps.push(step('host', 'done', plan.live === 'wordpress'
      ? 'Staging publishes as a fast static preview to its own folder on your hosting. Your live WordPress website is not touched.'
      : 'Staging publishes to its own folder on your hosting, with the same connection as your live website.'));
  }

  // HTTPS: the address works without it, so a failure here is reported with Retry, never undone.
  const sslDomain = hostOf(url) || sd;
  if (sslDomain !== sd) {
    // A staging host IA set up by hand somewhere else: its certificate is not on this hosting to check.
    steps.push(step('https', 'done', `Staging was set up at ${sslDomain}; your service provider looks after its HTTPS.`));
    return { steps, address: sslDomain, url, https: 'unknown' };
  }
  let https = 'unknown';
  const st = await h.sslStatus(username, sslDomain);
  const status = st?.ok ? String(st.data?.data?.status || st.data?.status || '') : '';
  if (status === 'active') {
    https = 'on';
    steps.push(step('https', 'done', 'HTTPS is on.'));
  } else if (status === 'installing' || status === 'waiting_for_retry') {
    https = 'starting';
    steps.push(step('https', 'done', 'The hosting is turning HTTPS on. It is usually on within a few minutes.'));
  } else {
    const setup = await h.sslSetup(username, sslDomain);
    if (setup?.ok) {
      https = 'starting';
      steps.push(step('https', 'done', 'HTTPS was asked for. It is usually on within a few minutes.'));
    } else {
      https = 'off';
      steps.push(step('https', 'failed', `HTTPS is not on yet: ${hostingerWords(setup)}. Your staging address works; press Retry to ask for HTTPS again.`));
    }
  }
  return { steps, address: sslDomain, url, https };
}

/** What Website > Staging shows about the staging address. Reads only. `kind` is what the live website publishes as. */
export async function stagingHostView(pool, site, deps = stagingHostDeps) {
  const targets = await deps.store.listTargets(pool, site.site_id);
  const production = targets.find((t) => t.env === 'production') || null;
  const staging = targets.find((t) => t.env === 'staging') || null;
  const isStatic = (production && (production.kind === 'sftp' || production.kind === 'folder')) || (!production && modeOf(site) === 'static');
  return { kind: isStatic ? 'static' : 'wordpress', ready: !!staging, address: staging ? hostOf(staging.public_url) : null, url: staging?.public_url || null, note: null };
}

export default { planStagingHost, setUpStagingHost, stagingHostView, hostingerWebsiteOf, isInside, bareDomain, hostingerWords, StagingSetupError, STAGING_PREFIX, STUDIO_ONLY, STEP_LABELS };

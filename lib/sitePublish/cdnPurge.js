// lib/sitePublish/cdnPurge.js — after a live publish, clear the website's Hostinger CDN cache.
//
// Seen 16 Nov 2026 (IA site, register "release night"): after Publish now the CDN kept serving the
// old home page (Age 199,741 s) until the cache was purged by hand through the Hostinger API.
// A static host's files change under the CDN's feet, so every LIVE publish on a Hostinger site
// asks for the purge.
//
// The call (Hostinger's current API reference, developers.hostinger.com, "Purge CDN cache"):
//   DELETE /api/hosting/v1/accounts/{username}/websites/{domain}/cdn/purge
//   200 purged; 422 the CDN is not enabled on the website; 404 the domain is not a website on
//   the account; 401, 500. It clears the CDN edge only (origin cache untouched); the domain is the
//   website's exact name, no www. (lib/hostinger.js purgeCdnCache.)
// The username and domain are read from the production target's folder,
// /home/<username>/domains/<domain>/public_html (stagingHost.js hostingerWebsiteOf).
//
// NEVER FAILS A PUBLISH. The files are already live when this runs. The answer is
//   { status: 'purged' | 'no_cdn' | 'skipped' | 'failed', note }
// `note` is plain words for the Portal to show and is set only when the purge failed (the website is
// live, but some visitors may see the old page for a while). A failure is also logged.

/** The default Hostinger calls. Test seam: deps.hostinger. */
export const cdnDeps = {
  hostinger: {
    purge: async (username, domain) => (await import('../hostinger.js')).purgeCdnCache(username, domain),
  },
};

const FAILED_NOTE = (why) => `Your website is live, but its cache could not be cleared (${why}). Some visitors may see the old page for a while. Publish again, or ask your service provider.`;

/**
 * @param {object} a
 * @param {'production'|'staging'} a.env
 * @param {object} a.target  the publish target row ({ kind, root_path, ... })
 * @param {object} [a.runEnv] process env (the dev stand-in check)
 * @param {(msg: string) => void} [a.log]   what happened, for the record
 * @param {(msg: string) => void} [a.warn]  a failed purge, which must be seen in the server log
 * @param {object} [deps]    { hostinger: { purge(username, domain) }, stubActive(env), website(rootPath), words(result) }
 * @returns {Promise<null | { status: string, note: string | null }>} null when this publish has no CDN to clear
 */
export async function purgeCdnAfterPublish({ env, target, runEnv = process.env, log = () => {}, warn = (m) => console.warn(m) }, deps = {}) {
  if (env !== 'production' || !target || target.kind !== 'sftp') return null;
  try {
    const staging = await import('./stagingHost.js');
    const stub = await import('../hostingerStub.js');
    const where = (deps.website || staging.hostingerWebsiteOf)(target.root_path);
    if (!where) { log('cdn purge skipped: the host folder is not a Hostinger website folder'); return { status: 'skipped', note: null }; }
    if ((deps.stubActive || stub.hostingerStubActive)(runEnv)) { log('cdn purge skipped: the Hostinger stand-in is on'); return { status: 'skipped', note: null }; }
    const r = await (deps.hostinger || cdnDeps.hostinger).purge(where.username, where.domain);
    if (r && r.ok) { log(`cdn purged for ${where.domain}`); return { status: 'purged', note: null }; }
    // 422: the CDN is not on for this website, so there is nothing cached at the edge to clear.
    if (r && r.status === 422) { log(`cdn purge: no CDN on ${where.domain}`); return { status: 'no_cdn', note: null }; }
    const why = (deps.words || staging.hostingerWords)(r);
    warn(`cdn purge FAILED for ${where.domain}: ${why}`);
    return { status: 'failed', note: FAILED_NOTE(why) };
  } catch (e) {
    warn(`cdn purge FAILED: ${e.message}`);
    return { status: 'failed', note: FAILED_NOTE(e.message || 'no answer') };
  }
}

export default { purgeCdnAfterPublish, cdnDeps };

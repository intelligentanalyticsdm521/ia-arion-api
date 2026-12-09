// lib/sitePublish/publisher.js — ONE publish, whatever the target
// (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22, work step 5).
//
// THE SEAM WITH THE BUILDER. The Design Builder's compiler (Portal
// src/design/compile.ts, compileSite) turns a site into files
// ({ "index.html": "...", "assets/p-1a2b.css": "...", ... }). Today the
// Portal compiles and hands the files here (POST /arion/sites/:id/publish).
// When the compiler also runs on the server, it calls publishSite() with the
// same map: nothing below changes.
//
// THE INTERFACE every target implements:
//   publish({ files: Map<path, Buffer>, manifest, previous, version, config, secret, site, redirects, log })
//     -> { uploaded, removed, skipped, switched }
//   'sftp'      static files over SFTP (Hostinger, any host)        targets/sftp.js
//   'wordpress' the IA plugin writes our pages into WordPress       targets/wordpress.js
//   'folder'    a folder on this machine (development only)         targets/folder.js
// Staging is not a kind: it is the same targets under env 'staging'.
//
// ORDER: tracking & scripts and the other page additions -> the static host's
// files (.htaccess) -> checked -> manifest -> a 'publishing' release (the
// version) -> the files stored once by sha256 -> the credential resolved ->
// the target -> 'live' (the previous live release becomes 'replaced') or
// 'failed' with the reason. A restore publishes an older release's stored
// bytes again as a new release (nothing is transformed twice).
//
// EVERY SITE (hotfix 10 Nov 2026, lib/sitePublish/fileGuard.js): server code
// and host settings files are refused twice. First the caller's files, before
// anything is transformed (the route checks them too). Then, before the
// release is started and anything is uploaded, every file that goes out,
// restores included; only our own generated .htaccess files (GENERATED_HOST_FILES,
// written by withStaticHostFiles on a static host) pass.
// AFTER A LIVE PUBLISH on a Hostinger static host the site's CDN cache is purged (lib/sitePublish/cdnPurge.js); a failure is a note, never a failed publish.
// AFTER A LIVE PUBLISH on a static host the search engines are told (studio build B5, lib/sitePublish/searchNotice.js):
// the sitemap to Google and Bing, the changed pages to IndexNow, whose key file the publish hosts. Never a failed publish.
// FREE WEBSITES on idasites.com (lib/freeSites/publishRules.js): taken down =
// no publish; the Free plan's file rules and the content scan before anything
// is written; no owner head/body code; the badge, the visit ping and the host
// rules on the way out; `hold` ('sleeping' | 'taken_down', only from
// lib/freeSites/lifecycle.js) puts the hold page up with every file kept. The
// free rules add to fileGuard.js, never replace it: the second net still runs
// over a free website's files (its .htaccess is one of GENERATED_HOST_FILES).

import { retiredWorkerFiles } from '../freeSites/retiredAppWorkers.js';
import * as M from './manifest.js';
import { incomingProblem, GENERATED_HOST_FILES } from './fileGuard.js';
import * as T from './transforms.js';
import { copySignedMedia } from './media.js';
import { pointKeptMediaHome } from './studioMedia.js';
import { withStructuredData } from './structuredData.js';
import * as S from './store.js';
import { resolveSecretRef } from './secretRef.js';
import { publishSftp } from './targets/sftp.js';
import { publishWordpress } from './targets/wordpress.js';
import { publishFolder } from './targets/folder.js';
import { resolveSiteBaseUrl } from '../pluginClient.js';
import * as Free from '../freeSites/publishRules.js';
import * as SI from '../siteIndex/store.js';
import { purgeCdnAfterPublish } from './cdnPurge.js';
import { pageDates, withPageDates, stampManifest } from './pageDates.js';
import { businessTimeZone, localParts } from '../businessTimeZone.js';
import * as SN from './searchNotice.js';
import fs from 'node:fs';

let widgetBytes = null;
/** The ALTCHA widget every published form loads from its own site (lib/vendor/altcha-widget). */
export function altchaWidget() {
  if (!widgetBytes) widgetBytes = fs.readFileSync(new URL('../vendor/altcha-widget/altcha.min.js', import.meta.url));
  return widgetBytes;
}

export const TARGETS = Object.freeze({
  sftp: (p, deps) => publishSftp(p, deps),
  wordpress: (p, deps) => publishWordpress(p, deps),
  folder: (p) => publishFolder(p),
});

export const ENVS = Object.freeze(['production', 'staging']);

export class PublishError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function parseJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

/** The site's publish mode: 'static' or 'wordpress' (every site before this one was WordPress). */
export function modeOf(site) {
  return site?.publish_mode === 'static' ? 'static' : 'wordpress';
}

/**
 * Where this environment publishes. Production on a WordPress site needs no
 * row: the website itself (its plugin) is the target. Anything else needs a
 * target set by IA (scripts/site-publish-target.mjs).
 */
export async function resolveTarget(pool, site, env, store = S) {
  const row = await store.getTarget(pool, site.site_id, env);
  const mode = modeOf(site);
  if (!row) {
    if (env === 'production' && mode === 'wordpress') return { kind: 'wordpress', env, implicit: true };
    // Create staging makes staging's host itself, for every Website Studio website (lib/sitePublish/stagingHost.js, 12 Nov 2026).
    throw new PublishError(env === 'staging'
      ? 'Staging has no address yet. Open Website > Staging and press Set up staging address.'
      : 'This website has no host to publish to yet. Website > Pages has the button that asks your service provider to set one up with you. Your drafts are safe until then.', 'NO_TARGET', 409);
  }
  // A WordPress target always writes to the website's own (live) address: the plugin there takes
  // the pages. So a 'wordpress' row under staging would put staging pages on the LIVE site
  // (12 Nov 2026, register: found reading the code, never triggered). Refused until WordPress
  // staging exists (SCOPE_WORDPRESS_STAGING_2026-11-13).
  if (env === 'staging' && row.kind === 'wordpress') {
    throw new PublishError('Staging for a WordPress website is not set up for publishing yet: it would change the live website. Ask your service provider.', 'STAGING_WORDPRESS_REFUSED', 409);
  }
  if (env === 'production') {
    const fits = mode === 'wordpress' ? row.kind === 'wordpress' : (row.kind === 'sftp' || row.kind === 'folder');
    if (!fits) {
      throw new PublishError(`Publishing is set to ${mode === 'wordpress' ? 'WordPress' : 'Static'}, but this website's host takes ${row.kind === 'wordpress' ? 'WordPress pages' : 'static files'}. Change it in Settings > ARION > Publishing, or ask your service provider to move the host.`, 'MODE_MISMATCH', 409);
    }
  }
  return row;
}

/**
 * @param {object} a
 * @param {object} a.pool
 * @param {object} a.site          the arion.site row
 * @param {'production'|'staging'} a.env
 * @param {Map<string, Buffer>} a.files
 * @param {boolean} [a.raw]        true: the files are already what goes live (a restore)
 * @param {object} [deps]          { store, targets, resolveSecret, pageTransforms, loadRedirects, log, env }
 */
export async function publishSite({ pool, site, env, files, note = null, by = null, raw = false, restoredFrom = null, hold = null, snapshotSha = null }, deps = {}) {
  if (!ENVS.includes(env)) throw new PublishError('Publish to production or staging.', 'BAD_ENV');
  if (hold && hold !== 'sleeping' && hold !== 'taken_down') throw new PublishError('Unknown hold.', 'BAD_HOLD');
  const store = deps.store || S;
  const targets = deps.targets || TARGETS;
  const log = deps.log || (() => {});
  if (!raw) {
    const bad = incomingProblem(files);
    if (bad) throw new PublishError(bad.message, 'FILE_NOT_ALLOWED');
  }
  const runEnv = deps.env || process.env;
  // The chat's seam (lib/siteIndex/store.js): the bubble on publish and the site's index. A caller
  // that brings its own store (the tests) brings this too, or goes without.
  const chatSeam = deps.siteIndex !== undefined ? deps.siteIndex : (deps.store ? null : SI);
  const free = await (deps.freeContext || Free.freeContext)({ pool, site, env: runEnv });
  if (hold && !free) throw new PublishError('Only a free website can be put on hold.', 'NOT_FREE', 409);
  const target = await resolveTarget(pool, site, env, store);
  if (await store.runningRelease(pool, site.site_id, env)) throw new PublishError('A publish of this website is already running. Wait for it to finish.', 'BUSY', 409);
  if (free && !hold) await Free.checkBeforePublish({ pool, site, files, ctx: free, by, env: runEnv }, (m, code, status) => new PublishError(m, code, status), deps.freeDeps || Free.freeDeps);

  // The website's redirects (ARION SEO > Redirects, piece 6): .htaccess on a static host, the plugin on WordPress.
  const redirects = deps.loadRedirects ? await deps.loadRedirects(pool, site) : store.loadRedirects ? await store.loadRedirects(pool, site.site_id) : [];
  let out = files;
  let media = { copied: 0, failed: 0 };
  // The last live publish: what changed (the upload), and each page's content hash and date (B4, pageDates.js).
  const prev = await store.lastLive(pool, site.site_id, env);
  const previous = prev ? parseJson(prev.manifest_json) : null;
  let dates = null;
  if (!raw) {
    // The pictures the platform keeps for this site (a WordPress import's, a saved post's library pictures).
    const kept = store.loadSiteMedia ? await store.loadSiteMedia(pool, site.site_id) : new Map();
    // They win at their own paths (named by their content): a page cannot send something else there.
    if (kept.size) { out = new Map(out); for (const [p, b] of kept) out.set(p, b); }
    // A page that names a kept picture by its public address (Website > Media, Website Studio's picker) names
    // the website's own /media/<file> instead (8 Dec 2026, lib/sitePublish/studioMedia.js): never back at this API.
    out = pointKeptMediaHome(out, site.site_id);
    let tracking = null;
    try { tracking = site.tracking_json ? T.normalizeTracking(parseJson(site.tracking_json) || {}) : null; } catch { tracking = null; }
    if (free) tracking = Free.trackingForFree(tracking);
    out = T.transformPages(out, { tracking, env, extra: deps.pageTransforms ? deps.pageTransforms(site, env) : [] });
    // Library pictures have signed addresses that expire in an hour: keep them in the site (lib/sitePublish/media.js).
    const copied = await copySignedMedia(out, { fetchImpl: deps.mediaFetch || fetch, env: deps.env || process.env });
    out = copied.files;
    media = { copied: copied.copied, failed: copied.failed };
    // Forms post to our API with the guard (piece 4): the stamp, the ALTCHA robot check, the widget's file.
    const base = String(runEnv.ARION_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
    if (base) out = T.withFormGuard(out, { siteId: String(site.site_id), base, widget: deps.altchaWidget ? deps.altchaWidget() : altchaWidget() });
    // The site's own 404 page, served at any missing address, and its beacon (piece 6).
    out = T.withNotFoundPage(out, { siteId: String(site.site_id), base });
    // Structured data for search engines (piece 6): the business on the home page, each post. Never fails a publish.
    let facts = null;
    try {
      facts = deps.structuredFacts ? await deps.structuredFacts(pool, site, env) : store.loadStructuredFacts ? await store.loadStructuredFacts(pool, site, env) : null;
      // facts.identity: the site's own name and logo for search engines when its design sets them (getida.ai = IDA AI).
      if (facts) out = withStructuredData(out, { origin: target.public_url || resolveSiteBaseUrl(site), brand: facts.brand, content: facts.content, identity: facts.identity || null, details: facts.details || null });
    } catch (e) { log(`structured data skipped: ${e.message}`); }
    // Each page's date (studio build B4): the sitemap's lastmod and the "Page updated" line. Never fails a publish.
    try {
      // Today and each post's day on the BUSINESS's clock, not the server's UTC (D-DATE-UTC-ARION-PAGE-DATES).
      const timeZone = await (deps.timeZoneOf || (deps.store ? async () => null : businessTimeZone))(pool, site.tenant_id).catch(() => null);
      dates = pageDates(files, { previous, content: facts?.content || null, timeZone, today: (deps.today || (() => localParts(new Date(), timeZone || undefined).date))() });
      out = withPageDates(out, dates);
    } catch (e) { dates = null; log(`page dates skipped: ${e.message}`); }
    // The website chat bubble (Ask your business, Phase 1): on a static host's live site when the
    // site's chat switch is on, so a Website Studio site needs nothing pasted. WordPress gets it from
    // the IA plugin; staging is a preview and gets none.
    if (chatSeam && env === 'production' && (target.kind === 'sftp' || target.kind === 'folder')) {
      const chatBase = String(runEnv.PUBLIC_CHAT_BASE_URL || runEnv.LUMEN_API_BASE_URL || '').replace(/\/+$/, '');
      try {
        if (chatBase && await chatSeam.chatBubbleOn(pool, site.site_id)) out = T.withChatBubble(out, { siteId: String(site.site_id), base: chatBase });
      } catch (e) { log(`chat bubble skipped: ${e.message}`); }
    }
    // Staging is never in search engines (piece 6).
    if (env === 'staging') out = T.forStaging(out);
    // An address that used to serve one of IDA's own apps keeps a kill-switch at the app's service-worker
    // path, so installed copies of the old app clear themselves and load the website (lifeiq, 7 Dec 2026).
    let noCacheFiles = [];
    if (target.kind === 'sftp' || target.kind === 'folder') {
      const retired = retiredWorkerFiles(site.free_address, out);
      for (const [p, buf] of retired.files) out.set(p, buf);
      noCacheFiles = retired.noCache;
    }
    if (target.kind === 'sftp' || target.kind === 'folder') out = T.withStaticHostFiles(out, { redirects, staging: env === 'staging', noCacheFiles });
  }
  if (free) out = Free.finishFiles(out, { site, ctx: free, hold, env: runEnv });
  // IndexNow's key file at the website's root (B5): a live publish on a static host carries it every time, so a later
  // publish never takes it away. The tests bring their own seam, or go without (like the chat's).
  const notice = deps.searchNotice !== undefined ? deps.searchNotice : (deps.store ? null : SN.defaults);
  let indexNowKey = null;
  if (notice && env === 'production' && !free && (target.kind === 'sftp' || target.kind === 'folder')) {
    try {
      indexNowKey = await SN.keyFor(pool, site, notice);
      if (SN.isIndexNowKey(indexNowKey)) { out = new Map(out); out.set(`${indexNowKey}.txt`, Buffer.from(indexNowKey, 'utf8')); } else indexNowKey = null;
    } catch (e) { indexNowKey = null; log(`IndexNow key skipped: ${e.message}`); }
  }
  try { M.checkFiles(out); } catch (e) { throw new PublishError(e.message, e.code || 'BAD_FILES'); }
  // The second net, before a release starts or a byte is uploaded: what goes out, ours excepted.
  const ours = target.kind === 'sftp' || target.kind === 'folder' ? GENERATED_HOST_FILES : [];
  const outBad = incomingProblem(out, { allow: ours });
  if (outBad) throw new PublishError(outBad.message, 'FILE_NOT_ALLOWED');

  const manifest = stampManifest(M.buildManifest(out), dates);
  const totals = M.totals(manifest);
  const { releaseId, version } = await store.startRelease(pool, {
    siteId: site.site_id, tenantId: site.tenant_id, env, kind: target.kind, manifest, totals, note, by, restoredFrom,
    // What the pages were compiled from (Publish now's snapshot, or the scheduled publish's): a later scheduled post
    // makes the same pages again (lib/sitePublish/scheduledPosts.js). A restore keeps none: its pages are older bytes.
    ...(snapshotSha && !raw ? { snapshotSha } : {}),
  });

  let result;
  try {
    await store.saveBlobs(pool, out, manifest);
    const secret = target.kind === 'sftp' ? await (deps.resolveSecret || resolveSecretRef)(target.secret_ref, { env: deps.env || process.env }) : null;
    const run = targets[target.kind];
    if (!run) throw new PublishError(`Unknown host kind ${target.kind}.`, 'BAD_TARGET');
    result = await run({ site, files: out, manifest, previous, version, config: target, secret, redirects, log, env: deps.env || process.env }, deps.targetDeps || {});
  } catch (e) {
    await store.finishRelease(pool, { releaseId, siteId: site.site_id, env, ok: false, error: e.message });
    if (e instanceof PublishError) throw e;
    throw new PublishError(`The website could not be published: ${e.message}`, e.code || 'PUBLISH_FAILED', 502);
  }
  await store.finishRelease(pool, { releaseId, siteId: site.site_id, env, ok: true, result });
  if (free && env === 'production') {
    try { await Free.afterPublish({ pool, site, ctx: free, by, hold }, deps.freeDeps || Free.freeDeps); } catch (e) { log(`free site wake not recorded: ${e.message}`); }
  }
  if (env === 'production') { try { await store.saveStorage(pool, site.site_id, totals.bytes); } catch { /* a number on a page, never a failed publish */ } }
  // What the website says, for its chat (arion.site_index, migration 172): built at every live
  // publish; a failure is logged, never a failed publish.
  if (env === 'production' && chatSeam && chatSeam.rebuildSiteIndex) {
    try {
      const built = await chatSeam.rebuildSiteIndex(pool, site);
      if (!built.ok) log(`site index not built: ${built.error}`);
    } catch (e) { log(`site index not built: ${e.message}`); }
  }
  // The CDN in front of a Hostinger site keeps serving the old pages after a publish (IA site, 16 Nov 2026):
  // clear it. The files are live already, so a failure is logged and handed back as a note, never thrown.
  let cdn = null;
  try { cdn = await purgeCdnAfterPublish({ env, target, runEnv, log, warn: deps.cdnWarn || ((m) => console.warn(`[sitePublish] ${site.site_id}: ${m}`)) }, deps.cdn || {}); } catch (e) { cdn = { status: 'failed', note: null }; }
  // Google, Bing and IndexNow (B5): one plain line for the Publish bar; a failure says so and never fails the publish.
  let search = null;
  if (notice && !free) {
    try {
      search = await SN.noticeSearchEngines({ pool, site, env, target, origin: target.public_url || resolveSiteBaseUrl(site), manifest, previous, files: out, key: indexNowKey, runEnv }, notice);
    } catch (e) { log(`search engines not told: ${e.message}`); }
  }
  return {
    releaseId, version, env, kind: target.kind, status: 'live', cdn, search,
    files: totals.count, bytes: totals.bytes, uploaded: result.uploaded, removed: result.removed, unchanged: result.skipped,
    media,
    url: target.public_url || (target.kind === 'wordpress' && resolveSiteBaseUrl(site) ? `${resolveSiteBaseUrl(site)}/` : null),
  };
}

/** Put an older release back: its stored bytes, published again as a new release. */
export async function restoreRelease({ pool, site, releaseId, by = null }, deps = {}) {
  const store = deps.store || S;
  const rel = await store.getRelease(pool, site.site_id, releaseId);
  if (!rel) throw new PublishError('That publish is not in this website\'s history.', 'NOT_FOUND', 404);
  if (rel.status === 'failed' || rel.status === 'publishing') throw new PublishError('Only a publish that went live can be put back.', 'NOT_RESTORABLE', 409);
  const manifest = parseJson(rel.manifest_json) || {};
  let files;
  try { files = await store.loadFiles(pool, manifest); } catch (e) { throw new PublishError(e.message, e.code || 'BLOB_MISSING', 409); }
  return publishSite({ pool, site, env: rel.env, files, raw: true, note: `Put back version ${rel.version}`, by, restoredFrom: rel.release_id }, deps);
}

export default { publishSite, restoreRelease, resolveTarget, modeOf, TARGETS, ENVS, PublishError };

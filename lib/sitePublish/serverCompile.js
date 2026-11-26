// lib/sitePublish/serverCompile.js - a Website Studio site's files, made on arion-api with the Portal's own
// compiler (D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH + D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026).
//
// THE COMPILER is the Portal's (src/design/compile.ts via src/arion/sites/sitePublish.ts compileForPublish,
// postPages.ts withPostPages, sitePublish.ts withLocalMedia), bundled by Portal
// scripts/build-server-publish.mjs into vendor/portal-site-publish/site-publish.mjs and pinned to the Portal
// commit in meta.json. test/server-publish-parity checks this file makes the same files as the Portal for the
// fixture the Portal wrote; the Portal's test/server-publish-bundle fails when the compiler changes and the
// bundle was not built again.
//
// WHAT IT IS MADE OF (the same inputs Publish now uses, SitePublishBar -> compileAndPublish):
//   the pages    the SNAPSHOT of the last live publish (the design, the Brand kit, the Brand kit icon, the
//                address and the form address, kept by POST /arion/sites/:id/publish since migration 180):
//                the pages as LAST PUBLISHED, never the pages the owner is still changing ("Your website only
//                changes when you press Publish now", design-studio-web-page How To).
//                A release with no snapshot (published before 180, or from a screen that adds its own pages):
//                the account's design ONLY when it has not changed since that release, the Brand kit read from
//                platform-api now (a kit that cannot be read refuses: never a site in slate), the icon from the
//                release's own icon files, the host's public address. A design changed since: refused, with
//                the words to say.
//   the posts    arion.site_post as GET /arion/sites/:id/site-posts/publish answers it (store.forPublish), through
//                JSON as the Portal receives it (dates as ISO text).
//   pictures     the paths the pages name on the Portal (/design-sample/...) fetched from the Portal's own
//                address (PORTAL_BASE_URL), as the browser fetches them from its own origin.
//
// Returns { files: Map<path, Buffer>, snapshot (the JSON text it was made from), from: 'snapshot' | 'design',
//   warnings: the sentences for any widget the compiler left empty (the Portal's own Publish now words) }.

import * as Posts from '../sitePosts/store.js';
import * as Design from '../siteDesign/store.js';
import * as S from './store.js';
import { toBuffers } from './manifest.js';
import { getBrandKit as defaultBrandKit } from '../brandKitClient.js';
import { shopFor as defaultShopFor } from './shopContext.js';

/** The Brand kit icon's files in a published site (Portal design/pack.ts ICON_PACK_SIZES). */
export const ICON_FILES = Object.freeze({ 16: 'favicon-16x16.png', 32: 'favicon-32x32.png', 48: 'favicon-48x48.png', 180: 'apple-touch-icon.png', 192: 'android-chrome-192x192.png', 512: 'android-chrome-512x512.png' });

export class CompileRefused extends Error {
  constructor(message, code) { super(message); this.name = 'CompileRefused'; this.code = code; }
}

export const COMPILE_WORDS = Object.freeze({
  never: 'Your website has never been published, so a scheduled post cannot go live by itself. Press Publish now once (Digital Presence > Website > Pages).',
  changed: 'Your website has changes you have not published yet, so a scheduled post did not publish them for you. Press Publish now (Digital Presence > Website > Pages) when your pages are ready: your posts go live with them.',
  noDesign: 'Your website has no pages saved on your account, so nothing was published. Open Website Studio (Digital Presence > Website > Pages) and press Publish now.',
  shop: 'Your shop could not be read just now, so nothing was published (your shop would have been replaced by an opening-soon line). It is tried again shortly.',
  kit: "Your brand colors and fonts could not be read just now, so nothing was published (your website would have lost its look). It is tried again shortly.",
});

let bundle = null;
/** The Portal's compiler (vendor/portal-site-publish). */
export async function loadCompiler() {
  if (!bundle) bundle = await import('../../vendor/portal-site-publish/site-publish.mjs');
  return bundle;
}

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** The Brand kit as the Portal holds it (platform-api /brand-kit), without arion's own cache flags. PURE. */
export function portalKit(kit) {
  if (!kit || typeof kit !== 'object') return null;
  const { neutral: _n, source: _s, stale: _t, ...rest } = kit;
  return rest;
}

/** The Brand kit icon a release carried, from its own icon files (PNG bytes as data addresses), or null. */
export async function iconFromRelease(pool, release, store = S) {
  const manifest = parse(release?.manifest_json) || {};
  const sub = {};
  for (const name of Object.values(ICON_FILES)) if (manifest[name]?.sha) sub[name] = manifest[name];
  if (!Object.keys(sub).length) return null;
  let files;
  try { files = await store.loadFiles(pool, sub); } catch { return null; }
  const png = {};
  for (const [size, name] of Object.entries(ICON_FILES)) {
    const b = files.get(name);
    if (b) png[size] = `data:image/png;base64,${Buffer.from(b).toString('base64')}`;
  }
  const sizes = Object.keys(png);
  if (!sizes.length) return null;
  return { src: png['512'] || png[sizes[sizes.length - 1]], alt: 'Brand kit icon', png };
}

/** The address Publish now hands the compiler: the host's public address for production (originFor), else none. PURE. */
export function originOf(target) {
  const u = String(target?.public_url || '').trim();
  return u ? u.replace(/\/+$/, '') : null;
}

/**
 * The snapshot a scheduled publish compiles: the last live release's own, else one made of the account's design
 * (only when unchanged since that release), the Brand kit now and the release's icon.
 */
export async function snapshotFor({ pool, site, release, deps = {} }) {
  const store = deps.store || S;
  if (!release) throw new CompileRefused(COMPILE_WORDS.never, 'NEVER_PUBLISHED');
  const kept = release.snapshot_sha256 ? await store.loadSnapshot(pool, release.snapshot_sha256) : null;
  if (kept && kept.v === 1 && kept.site) return { snapshot: kept, from: 'snapshot' };

  const design = await (deps.getDesign || Design.getDesign)(pool, site.site_id, 'production');
  const parsed = parse(design?.design_json);
  if (!parsed || !Array.isArray(parsed.pages) || !parsed.pages.length) throw new CompileRefused(COMPILE_WORDS.noDesign, 'NO_DESIGN');
  const releasedAt = new Date(release.started_at).getTime();
  if (!(new Date(design.updated_at).getTime() <= releasedAt)) throw new CompileRefused(COMPILE_WORDS.changed, 'DESIGN_CHANGED');
  const kit = await (deps.getBrandKit || defaultBrandKit)(site.tenant_id);
  if (!kit || kit.stale || kit.source === 'unavailable') throw new CompileRefused(COMPILE_WORDS.kit, 'KIT_UNREADABLE');
  const target = await store.getTarget(pool, site.site_id, 'production');
  const brandIcon = await iconFromRelease(pool, release, store);
  return { snapshot: { v: 1, site: parsed, kit: portalKit(kit), brandIcon, origin: originOf(target), formAction: null }, from: 'design' };
}

/**
 * The files a publish sends, from a snapshot and the posts. `now` dates the posts (which are live) and the
 * post pages' "today" exactly as Publish now does at its own moment.
 */
export async function compileSnapshot({ snapshot, posts, now = new Date(), env = process.env, fetchImpl = fetch, compiler = null, shop = null }) {
  const c = compiler || await loadCompiler();
  const s = snapshot;
  // The shop the Shop / Product / Cart / Donate widgets sell from is a module value in the compiler (the Studio
  // sets it in the browser). Set here, for THIS business, around the compile (which is synchronous: nothing else
  // can compile in between), and cleared after, so one business's shop never reaches the next compile
  // (D-SCHEDULED-PUBLISH-HAS-NO-SHOP).
  let files;
  c.setShopContext?.({ shopKey: shop?.shopKey || null, apiBase: shop?.apiBase || null, orgName: shop?.orgName || null, products: shop?.products || null });
  try {
    files = c.compileForPublish(s.site, {
      kit: s.kit || undefined,
      brandIcon: s.brandIcon || null,
      origin: s.origin || undefined,
      formAction: s.formAction || undefined,
      extraPages: (x) => c.withPostPages(x, posts, now),
    });
  } finally {
    c.resetShopContext?.();
  }
  // Pictures the pages name on the Portal (/design-sample/...): from the Portal's own address, as the browser does.
  const portal = String(env.PORTAL_BASE_URL || '').replace(/\/+$/, '');
  const withMedia = await c.withLocalMedia(files, (p) => (portal ? fetchImpl(`${portal}${p}`, { signal: AbortSignal.timeout(20_000) }) : Promise.resolve({ ok: false })));
  return withMedia;
}

/**
 * Everything a scheduled publish of `site` sends: { files (Map), snapshotJson, from, release, warnings }.
 * @throws {CompileRefused}
 */
export async function compileForSchedule({ pool, site, now = new Date(), env = process.env, deps = {} }) {
  const store = deps.store || S;
  const release = await store.lastLive(pool, site.site_id, 'production');
  const { snapshot, from } = await snapshotFor({ pool, site, release, deps });
  // The posts exactly as the Portal receives them (through JSON: dates as ISO text).
  const posts = JSON.parse(JSON.stringify(await (deps.forPublish || Posts.forPublish)(pool, site.site_id, now)));
  // The business's shop, so its Shop widgets publish as a shop. A shop that cannot be READ refuses the publish (the
  // live site stays as it was; the scheduler tries again in 15 minutes): publishing without it would put "opening
  // soon" over a working shop. A business with NO shop is a null answer and publishes as it always did.
  let shop = null;
  try { shop = await (deps.shopFor || defaultShopFor)(pool, site.tenant_id, { env, fetchImpl: deps.fetchImpl || fetch }); }
  catch (e) {
    console.warn(`[scheduled-posts] ${site.site_id}: rule=scheduled_site_publish_shop_unread detail=${e?.message}`);
    throw new CompileRefused(COMPILE_WORDS.shop, 'SHOP_UNREADABLE');
  }
  const files = await compileSnapshot({ snapshot, posts, now, env, fetchImpl: deps.fetchImpl || fetch, compiler: deps.compiler || null, shop });
  // A widget type the compiler does not know draws nothing: the Portal's Publish now says which one on which page
  // ("Published with a problem"); the scheduled publish asks the same question of the same pages, with the Portal's
  // own functions from the bundle, and hands the sentences back for the job to record. An older bundle without the
  // functions says nothing, as before.
  const c = deps.compiler || await loadCompiler();
  const warnings = c.unknownWidgets && c.publishWarningLines ? c.publishWarningLines(c.unknownWidgets(snapshot.site)) : [];
  return { files: toBuffers(files), snapshotJson: JSON.stringify(snapshot), from, release, warnings };
}

export default { ICON_FILES, COMPILE_WORDS, CompileRefused, loadCompiler, portalKit, iconFromRelease, originOf, snapshotFor, compileSnapshot, compileForSchedule };

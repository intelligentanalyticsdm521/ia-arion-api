// lib/sitePublish/targets/wordpress.js — a site that stays on WordPress: the IA
// plugin writes OUR compiled pages into the website (no Elementor) through its
// site-token route POST /wp-json/ia/v1/compiled-site (IA plugin 2.0.6), secured
// like the plugin's other platform routes (the site token only; a WordPress
// admin cannot publish through it).
//
// CHANGED FILES ONLY, the same way as the static target: the plugin answers
// its manifest (GET /compiled-site), only files whose sha256 changed are sent,
// and the files the site no longer has are named for removal. The plugin keeps
// each page as a WordPress page too (so the owner sees it in WordPress) and
// serves our compiled document at its address.

import { diffManifest } from '../manifest.js';
import { pluginGet, pluginPost } from '../../pluginClient.js';

/** Bytes per request: a large site goes in several posts. */
export const CHUNK_BYTES = 6 * 1024 * 1024;

export async function publishWordpress({ site, files, manifest, previous, version, redirects = [], log = () => {} }, deps = {}) {
  const get = deps.pluginGet || pluginGet;
  const post = deps.pluginPost || pluginPost;
  const now = await get(site, '/compiled-site', { timeoutMs: 20_000 });
  if (!now.ok && now.status === 404) {
    throw Object.assign(new Error('The website runs an older IA plugin that cannot take pages from here. It needs version 2.0.6.'), { code: 'PLUGIN_TOO_OLD' });
  }
  const onSite = now.ok && now.data && typeof now.data.manifest === 'object' ? now.data.manifest : null;
  const { upload, remove, same } = diffManifest(onSite || previous, manifest);

  // Chunks of whole files.
  const batches = [];
  let cur = [];
  let size = 0;
  for (const rel of upload) {
    const b = files.get(rel);
    if (cur.length && size + b.length > CHUNK_BYTES) { batches.push(cur); cur = []; size = 0; }
    cur.push({ path: rel, base64: b.toString('base64') });
    size += b.length;
  }
  if (cur.length || !batches.length) batches.push(cur);

  for (let i = 0; i < batches.length; i += 1) {
    const last = i === batches.length - 1;
    const r = await post(site, '/compiled-site', {
      version,
      files: batches[i],
      // The switch happens with the last post: the manifest, removals and redirects.
      ...(last ? { manifest, remove, redirects, commit: true } : { commit: false }),
    }, { timeoutMs: 120_000 });
    if (!r.ok) {
      const why = r.pluginStatus === 'token_invalid' ? 'The website did not accept our site key.' : (r.errorText || `The website answered ${r.status || 'nothing'}.`);
      throw Object.assign(new Error(`WordPress did not take the pages: ${why}`), { code: 'WORDPRESS_REFUSED' });
    }
  }
  log(`wordpress: ${upload.length} sent in ${batches.length} post(s), ${same.length} unchanged, ${remove.length} removed`);
  return { uploaded: upload.length, removed: remove.length, skipped: same.length, switched: 'swap' };
}

export default { publishWordpress, CHUNK_BYTES };

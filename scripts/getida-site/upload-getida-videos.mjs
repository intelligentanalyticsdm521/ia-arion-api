#!/usr/bin/env node
// scripts/getida-site/upload-getida-videos.mjs: the demo videos, self-hosted on the site
// (LAUNCH_LIST_IDA_2026-11-13 item A; hosting choice pending Brandon, this is the self-hosted plan).
//
//   node scripts/getida-site/upload-getida-videos.mjs                          dry run: what would go where, what is missing
//   node scripts/getida-site/upload-getida-videos.mjs --host preview.getida.ai --upload       the private preview (subdomain folder)
//   node scripts/getida-site/upload-getida-videos.mjs --host getida.ai --upload --confirm getida.ai   the public site: Brandon's go only
//
// What: every video the site lists (scripts/dev/getida-site/videos.mjs VIDEO_SERIES), .mp4, its
// .vtt captions and its .jpg poster (14 Nov 2026), from knowledge-base/sales-and-marketing/demo-videos/series/<series>/, to
// <site folder>/videos/<series>/<file>. Only files that are not there at the same size are sent.
// Nothing else on the host is touched: it never writes the site's release manifest
// (.ia-manifest.json), so a later Website Studio publish leaves the videos alone (a swap publish
// removes only files an earlier release published).
//
// Refuses: a listed file that is missing from the series folder; the public getida.ai without
// --confirm getida.ai; any host that is not getida.ai or a getida.ai subdomain on IA's hosting.
// The SFTP key is read with the signed-in Azure CLI (Key Vault ARION-HOSTINGER-SSH-*) and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { VIDEO_SERIES, HELD, videoFiles } from '../dev/getida-site/videos.mjs';

export const DEFAULTS = Object.freeze({
  seriesDir: 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/demo-videos/series',
  hostingUser: 'u142423944',
  vault: 'kv-iadm-prod',
});

/** The public site's folder on IA's hosting (RUNBOOK_GETIDA_GO_LIVE, getida.ai website launch day). */
export const PUBLIC_ROOT = `/home/${DEFAULTS.hostingUser}/domains/getida.ai/public_html`;

/**
 * The upload plan: every listed file with its local path and size, what is missing, and the series
 * folder's recorded episodes the site does not list yet. Pure on the given file reader.
 * @param {{ seriesDir: string, exists?: (p) => boolean, size?: (p) => number, listDir?: (p) => string[] }} io
 */
export function uploadPlan({ seriesDir, exists = fs.existsSync, size = (p) => fs.statSync(p).size, listDir = (p) => (fs.existsSync(p) ? fs.readdirSync(p) : []) } = {}) {
  const files = [];
  const missing = [];
  for (const v of videoFiles()) {
    for (const [kind, sitePath] of [['mp4', v.mp4], ['vtt', v.vtt], ['jpg', v.poster]]) {
      const local = path.join(seriesDir, v.series, `${v.file}.${kind}`);
      if (!exists(local)) { missing.push(local); continue; }
      files.push({ local, remote: sitePath.replace(/^\//, ''), bytes: size(local) });
    }
  }
  const listed = new Set([...videoFiles().map((v) => `${v.series}/${v.file}`), ...HELD]);
  const unlisted = [];
  for (const s of listDir(seriesDir)) {
    for (const f of listDir(path.join(seriesDir, s))) {
      const m = /^(.+)\.mp4$/.exec(f);
      if (m && !listed.has(`${s}/${m[1]}`)) unlisted.push(`${s}/${m[1]}`);
    }
  }
  return { files, missing, unlisted, bytes: files.reduce((n, f) => n + f.bytes, 0) };
}

/**
 * DEV ONLY: the same files into a local site folder (the dev publish folder, lib/sitePublish/targets/folder.js), so
 * the dev site plays every video with its poster (15 Nov 2026: only Meet IDA 1 had been copied there, so the other
 * videos had no poster and no file and showed as black boxes). Copies only what is not there at the same size, and
 * never writes the site's release manifest, so a Website Studio publish leaves the videos alone.
 * @returns {{ copied: string[], same: string[] }}
 */
export function copyToFolder(plan, dir, { exists = fs.existsSync, size = (p) => fs.statSync(p).size, copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); } } = {}) {
  const copied = [];
  const same = [];
  for (const f of plan.files) {
    const dest = path.join(dir, ...f.remote.split('/'));
    if (!path.resolve(dest).startsWith(path.resolve(dir) + path.sep)) throw new Error(`bad path ${f.remote}`);
    if (exists(dest) && size(dest) === f.bytes) { same.push(f.remote); continue; }
    copy(f.local, dest);
    copied.push(f.remote);
  }
  return { copied, same };
}

/** Where on the host, or why not. Pure. */
export function targetFor(host, { confirm = null } = {}) {
  const h = String(host || '').toLowerCase();
  if (h === 'getida.ai') {
    if (confirm !== 'getida.ai') return { refused: 'the public getida.ai needs --confirm getida.ai (Brandon\'s go)' };
    return { root: PUBLIC_ROOT, subdomain: false };
  }
  if (/^[a-z0-9-]+\.getida\.ai$/.test(h) && h !== 'www.getida.ai') return { subdomain: true };
  return { refused: `${host} is not getida.ai or a getida.ai subdomain` };
}

function kv(name, vault = DEFAULTS.vault) {
  return execFileSync('az', ['keyvault', 'secret', 'show', '--vault-name', vault, '--name', name, '--query', 'value', '-o', 'tsv'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const seriesDir = flag('series-dir', DEFAULTS.seriesDir);
  const host = flag('host', 'preview.getida.ai');
  const plan = uploadPlan({ seriesDir });
  console.log(`Series folder: ${seriesDir}`);
  console.log(`Listed on the site: ${VIDEO_SERIES.length} series, ${plan.files.length} files, ${(plan.bytes / 1048576).toFixed(1)} MB`);
  for (const f of plan.files) console.log(`  ${f.remote}  (${(f.bytes / 1048576).toFixed(1)} MB)`);
  if (plan.unlisted.length) console.log(`Recorded but not listed on the site yet (add to scripts/dev/getida-site/videos.mjs): ${plan.unlisted.join(', ')}`);
  if (plan.missing.length) { console.error(`REFUSED: listed but missing: ${plan.missing.join(', ')}`); process.exit(2); }
  const t = targetFor(host, { confirm: flag('confirm', null) });
  if (t.refused) { console.error(`REFUSED: ${t.refused}`); process.exit(2); }
  if (!argv.includes('--upload')) { console.log(`dry run: would upload to ${host}${t.root ? ` (${t.root})` : ' (its subdomain folder)'} under videos/. Add --upload.`); return; }

  let root = t.root;
  if (t.subdomain) {
    const { findSubdomain } = await import('./preview-getida-site.mjs');
    const found = await findSubdomain(host);
    if (found.parentMissing || !found.row) { console.error(`STOPPED: ${host} is not on IA's hosting yet (make it with preview-getida-site.mjs --make-subdomain).`); process.exit(3); }
    root = found.row.root_directory;
  }
  const { connectSftp } = await import('../../lib/sitePublish/targets/sftp.js');
  const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');
  const conn = await connectSftp({ host: kv('ARION-HOSTINGER-SSH-HOST'), port: Number(kv('ARION-HOSTINGER-SSH-PORT')) || 22, username: kv('ARION-HOSTINGER-SSH-USER'), privateKey: rehydratePem(kv('ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM')) });
  const { sftp } = conn;
  let sent = 0;
  let same = 0;
  try {
    const made = new Set();
    for (const f of plan.files) {
      const dest = `${root.replace(/\/+$/, '')}/${f.remote}`;
      const dirs = path.posix.dirname(dest).split('/');
      for (let i = 2; i <= dirs.length; i++) {
        const d = dirs.slice(0, i).join('/');
        if (!d || made.has(d)) continue;
        try { await sftp.mkdir(d); } catch { /* exists */ }
        made.add(d);
      }
      let have = -1;
      try { have = (await sftp.stat(dest)).size; } catch { /* not there */ }
      if (have === f.bytes) { same += 1; continue; }
      await sftp.writeFile(`${dest}.ia-next`, fs.readFileSync(f.local));
      try { await sftp.unlink(dest); } catch { /* new */ }
      await sftp.rename(`${dest}.ia-next`, dest);
      sent += 1;
      console.log(`  sent ${f.remote}`);
    }
  } finally { try { conn.end(); } catch { /* closing */ } }
  console.log(`done: ${sent} sent, ${same} already there -> https://${host}/videos/`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
}

export default { uploadPlan, copyToFolder, targetFor, PUBLIC_ROOT, DEFAULTS };

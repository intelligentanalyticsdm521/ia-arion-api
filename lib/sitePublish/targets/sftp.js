// lib/sitePublish/targets/sftp.js — static files to a host over SFTP
// (Hostinger: the site's public_html; any SFTP host the same way).
//
// CHANGED FILES ONLY. The host keeps our manifest (.ia-manifest.json, kept
// private by .htaccess); the next publish reads it, so only files whose sha256
// changed are sent, and files the site no longer has are removed. When the
// host's manifest cannot be read, the last release's manifest is used; with
// neither, everything is sent.
//
// THE SWITCH ('swap', the default, works on any host). Every changed file is
// written beside its final name first (<name>.ia-next-<version>), then all of
// them are renamed into place in one quick pass, pages last, so a visitor
// never gets a page whose new CSS is not there yet; a rename over an existing
// file uses the posix-rename extension where the server has it (OpenSSH,
// Hostinger), else remove-then-rename. Files no longer in the site are removed
// after the switch.
//
// THE SWITCH ('folder', where the host lets us rename the web root). The whole
// release is written to <root>.ia-v<version>, then the root is renamed aside
// (<root>.ia-prev) and the new folder renamed into its place; the previous
// folder is kept until the next publish. Every file is sent (a new folder has
// nothing in it).
//
// The credential arrives already resolved (secretRef.js) and is never logged.

import path from 'node:path/posix';
import { Client } from 'ssh2';
import { MANIFEST_FILE, diffManifest, emptiedDirs } from '../manifest.js';

/** Open an SFTP session. Test seam: deps.connect returns { sftp, end }. */
export function connectSftp({ host, port = 22, username, password, privateKey, readyTimeout = 20_000 }) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) { conn.end(); return reject(err); }
        resolve({ sftp: promisify(sftp), end: () => conn.end() });
      });
    });
    conn.on('error', (e) => reject(Object.assign(new Error(`The host refused the connection (${e.level || e.code || 'error'})`), { code: 'SFTP_CONNECT' })));
    conn.connect({ host, port, username, password, privateKey, readyTimeout });
  });
}

/** The few SFTP calls we use, as promises. */
export function promisify(s) {
  const p = (fn, ...args) => new Promise((res, rej) => fn.call(s, ...args, (e, v) => (e ? rej(e) : res(v))));
  return {
    readFile: (f) => p(s.readFile, f),
    writeFile: (f, data) => p(s.writeFile, f, data),
    mkdir: (d) => p(s.mkdir, d),
    stat: (f) => p(s.stat, f),
    unlink: (f) => p(s.unlink, f),
    rmdir: (d) => p(s.rmdir, d),
    readdir: (d) => p(s.readdir, d),
    rename: (a, b) => p(s.rename, a, b),
    posixRename: typeof s.ext_openssh_rename === 'function' ? (a, b) => p(s.ext_openssh_rename, a, b) : null,
  };
}

async function exists(sftp, f) {
  try { await sftp.stat(f); return true; } catch { return false; }
}

/** mkdir -p, remembering what exists. */
async function ensureDir(sftp, dir, made) {
  if (!dir || dir === '/' || dir === '.' || made.has(dir)) return;
  await ensureDir(sftp, path.dirname(dir), made);
  if (!(await exists(sftp, dir))) {
    try { await sftp.mkdir(dir); } catch (e) { if (!(await exists(sftp, dir))) throw e; }
  }
  made.add(dir);
}

/** Rename over an existing file: posix-rename when the server has it, else remove first. */
async function replace(sftp, from, to) {
  if (sftp.posixRename) { await sftp.posixRename(from, to); return; }
  try { await sftp.unlink(to); } catch { /* not there yet */ }
  await sftp.rename(from, to);
}

async function readRemoteManifest(sftp, root) {
  try {
    const raw = await sftp.readFile(`${root}/${MANIFEST_FILE}`);
    const m = JSON.parse(raw.toString('utf8'));
    return m && typeof m.files === 'object' ? m.files : null;
  } catch {
    return null;
  }
}

/** Pages last, so a page never points at a CSS or JS file that is not there yet. */
function switchOrder(paths) {
  return [...paths].sort((a, b) => (a.endsWith('.html') === b.endsWith('.html') ? a.localeCompare(b) : a.endsWith('.html') ? 1 : -1));
}

/**
 * @param {object} p
 * @param {Map<string, Buffer>} p.files     every file of the release
 * @param {object} p.manifest                path -> { sha, size }
 * @param {object|null} p.previous           the last release's manifest
 * @param {number} p.version
 * @param {object} p.config                  { host, port, username, root_path, switch_mode, public_url }
 * @param {object} p.secret                  { password } | { privateKey }
 */
export async function publishSftp({ files, manifest, previous, version, config, secret, log = () => {} }, deps = {}) {
  const root = String(config.root_path || '').replace(/\/+$/, '');
  if (!root || !root.startsWith('/') || root.split('/').includes('..')) {
    throw Object.assign(new Error('The publish folder on the host is not set.'), { code: 'SFTP_NO_ROOT' });
  }
  const conn = await (deps.connect || connectSftp)({ host: config.host, port: config.port || 22, username: config.username, ...secret });
  const { sftp } = conn;
  try {
    const made = new Set();
    const stamp = JSON.stringify({ version, publishedAt: new Date().toISOString(), files: manifest });

    if (config.switch_mode === 'folder') {
      const next = `${root}.ia-v${version}`;
      const prev = `${root}.ia-prev`;
      await ensureDir(sftp, next, made);
      for (const rel of [...files.keys()].sort()) {
        const dest = `${next}/${rel}`;
        await ensureDir(sftp, path.dirname(dest), made);
        await sftp.writeFile(dest, files.get(rel));
      }
      await sftp.writeFile(`${next}/${MANIFEST_FILE}`, Buffer.from(stamp));
      if (await exists(sftp, prev)) await removeTree(sftp, prev);
      if (await exists(sftp, root)) await sftp.rename(root, prev);
      await sftp.rename(next, root);
      log(`folder switch: ${files.size} files, version ${version}`);
      return { uploaded: files.size, removed: 0, skipped: 0, switched: 'folder' };
    }

    // swap
    await ensureDir(sftp, root, made);
    const onHost = await readRemoteManifest(sftp, root);
    const { upload, remove, same } = diffManifest(onHost || previous, manifest);
    const temp = (rel) => `${root}/${rel}.ia-next-${version}`;
    for (const rel of upload) {
      await ensureDir(sftp, path.dirname(`${root}/${rel}`), made);
      await sftp.writeFile(temp(rel), files.get(rel));
    }
    for (const rel of switchOrder(upload)) await replace(sftp, temp(rel), `${root}/${rel}`);
    let removed = 0;
    for (const rel of remove) {
      try { await sftp.unlink(`${root}/${rel}`); removed += 1; } catch { /* already gone */ }
    }
    // Folders left empty go too (an empty folder answers Forbidden, not the 404 page); a folder with anything in it stays.
    for (const d of emptiedDirs(remove, manifest)) { try { await sftp.rmdir(`${root}/${d}`); } catch { /* not empty or gone */ } }
    await sftp.writeFile(`${root}/${MANIFEST_FILE}.ia-next-${version}`, Buffer.from(stamp));
    await replace(sftp, `${root}/${MANIFEST_FILE}.ia-next-${version}`, `${root}/${MANIFEST_FILE}`);
    log(`swap: ${upload.length} sent, ${same.length} unchanged, ${removed} removed (manifest from ${onHost ? 'the host' : previous ? 'the last release' : 'nowhere: first publish'})`);
    return { uploaded: upload.length, removed, skipped: same.length, switched: 'swap' };
  } finally {
    try { conn.end(); } catch { /* closing */ }
  }
}

async function removeTree(sftp, dir) {
  let list = [];
  try { list = await sftp.readdir(dir); } catch { return; }
  for (const e of list) {
    const p = `${dir}/${e.filename}`;
    const isDir = e.attrs && typeof e.attrs.isDirectory === 'function' ? e.attrs.isDirectory() : String(e.longname || '').startsWith('d');
    if (isDir) await removeTree(sftp, p);
    else await sftp.unlink(p);
  }
  await sftp.rmdir(dir);
}

export default { publishSftp, connectSftp, promisify };

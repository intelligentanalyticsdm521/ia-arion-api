// lib/sitePublish/targets/folder.js — the DEVELOPMENT target: the files go to a
// folder on this machine. It writes into the same folder the Design Builder's
// dev publish target serves (Portal scripts/design/dev-publish.mjs: the
// system temp folder's ia-design-publish/<id>, opened at /__site/<id> on
// 127.0.0.1:5190), so a site published here opens there. Never in production.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MANIFEST_FILE, diffManifest, emptiedDirs } from '../manifest.js';

export function folderRoot(env = process.env) {
  return path.resolve(env.SITE_PUBLISH_FOLDER || path.join(os.tmpdir(), 'ia-design-publish'));
}

export async function publishFolder({ files, manifest, previous, version, config, env = process.env, log = () => {} }) {
  if (env.NODE_ENV === 'production') throw Object.assign(new Error('The folder target is for development only.'), { code: 'FOLDER_IN_PRODUCTION' });
  const base = folderRoot(env);
  const name = String(config.root_path || '').replace(/[^A-Za-z0-9-]/g, '');
  if (!name) throw Object.assign(new Error('The folder target has no folder name.'), { code: 'FOLDER_NO_ROOT' });
  const dir = path.join(base, name);
  if (!dir.startsWith(base + path.sep)) throw new Error('bad folder');
  let onDisk = null;
  try { onDisk = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8')).files || null; } catch { /* first publish */ }
  const { upload, remove, same } = diffManifest(onDisk || previous, manifest);
  for (const rel of upload) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(`${f}.ia-next`, files.get(rel));
    fs.renameSync(`${f}.ia-next`, f);
  }
  for (const rel of remove) fs.rmSync(path.join(dir, rel), { force: true });
  for (const d of emptiedDirs(remove, manifest)) { try { fs.rmdirSync(path.join(dir, d)); } catch { /* not empty or gone */ } }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify({ version, files: manifest }));
  log(`folder ${dir}: ${upload.length} written, ${same.length} unchanged, ${remove.length} removed`);
  return { uploaded: upload.length, removed: remove.length, skipped: same.length, switched: 'swap', dir };
}

export default { publishFolder, folderRoot };

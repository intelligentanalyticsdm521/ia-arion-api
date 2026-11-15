// scripts/ia-site-cutover/wp-backup.mjs: PRODUCTION host files. Saves the old WordPress site of
// intelligentanalyticsdm.com aside so it can be restored (Brandon's go, 15 Nov 2026: "we launch the new static
// site, save the old site to a backup so we can restore if needed").
//
// Two phases, each a dry run unless --apply --confirm intelligentanalyticsdm.com:
//   node scripts/ia-site-cutover/wp-backup.mjs before     copy WordPress's .htaccess into the backup folder (the
//                                                       site keeps working; Publish now replaces .htaccess next)
//   node scripts/ia-site-cutover/wp-backup.mjs after      AFTER Publish now: move every WordPress file and folder
//                                                       into the backup folder (a rename on the same disk; nothing
//                                                       is deleted). The new site's own files (its manifest) and
//                                                       the kept folders stay.
//   node scripts/ia-site-cutover/wp-backup.mjs restore    put the moved items back (and WordPress's .htaccess)
//
// Backup folder: /home/<user>/domains/intelligentanalyticsdm.com/wp-legacy-20261115 (outside public_html, so it is
// never served). Kept in public_html: staging/, portal/, iadm-template-lab/, .private, .well-known, the new site.

import { SecretClient } from '@azure/keyvault-secrets';
import { AzureCliCredential } from '@azure/identity';
import { connectSftp } from '../../lib/sitePublish/targets/sftp.js';
import { rehydratePem } from '../../lib/sitePublish/secretRef.js';
import { MANIFEST_FILE } from '../../lib/sitePublish/manifest.js';

const DOMAIN = 'intelligentanalyticsdm.com';
const KEEP = new Set(['staging', 'portal', 'iadm-template-lab', '.private', '.well-known', MANIFEST_FILE]);
const args = process.argv.slice(2);
const phase = args[0];
const apply = args.includes('--apply');
const confirm = args[args.indexOf('--confirm') + 1];
if (!['before', 'after', 'restore'].includes(phase)) { console.error('usage: wp-backup.mjs before|after|restore [--apply --confirm ' + DOMAIN + ']'); process.exit(2); }
if (apply && confirm !== DOMAIN) { console.error(`REFUSED: --apply needs --confirm ${DOMAIN}`); process.exit(2); }

const kv = new SecretClient('https://kv-iadm-prod.vault.azure.net/', new AzureCliCredential());
const get = async (n) => (await kv.getSecret(n)).value;
const [host, port, username, key] = await Promise.all(['ARION-HOSTINGER-SSH-HOST', 'ARION-HOSTINGER-SSH-PORT', 'ARION-HOSTINGER-SSH-USER', 'ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM'].map(get));
const { sftp, end } = await connectSftp({ host, port: Number(port || 22), username, privateKey: rehydratePem(key) });
const base = `/home/${username}/domains/${DOMAIN}`;
const root = `${base}/public_html`;
const bak = `${base}/wp-legacy-20261115`;
const names = async (d) => (await sftp.readdir(d)).map((x) => x.filename).filter((n) => n !== '.' && n !== '..').sort();
const exists = async (p) => { try { await sftp.stat(p); return true; } catch { return false; } };
const say = (s) => console.log((apply ? '' : '[dry run] ') + s);

async function run() {
  if (!(await exists(bak))) { say(`create ${bak}`); if (apply) await sftp.mkdir(bak); }
  if (phase === 'before') {
    const src = `${root}/.htaccess`;
    if (!(await exists(src))) { console.log('no .htaccess in public_html'); }
    else {
      const buf = await sftp.readFile(src);
      if (/DirectoryIndex index\.html/.test(buf.toString('utf8')) && !/WordPress/i.test(buf.toString('utf8'))) { console.log('public_html/.htaccess is already the new site\'s; nothing to copy'); }
      else { say(`copy .htaccess (${buf.length} bytes) -> ${bak}/.htaccess.wordpress`); if (apply) await sftp.writeFile(`${bak}/.htaccess.wordpress`, buf); }
    }
    console.log('public_html today:', (await names(root)).join(' '));
  } else if (phase === 'after') {
    if (!(await exists(`${root}/${MANIFEST_FILE}`))) { console.log('REFUSED: the new site is not published here yet (no manifest). Press Publish now first.'); process.exitCode = 2; return; }
    const man = JSON.parse((await sftp.readFile(`${root}/${MANIFEST_FILE}`)).toString('utf8'));
    const ours = new Set(Object.keys(man.files || {}).map((p) => p.split('/')[0]));
    const move = (await names(root)).filter((n) => !KEEP.has(n) && !ours.has(n));
    console.log(`new site version ${man.version}: ${ours.size} top-level names kept`);
    for (const n of move) {
      const to = `${bak}/${n}`;
      if (await exists(to)) { console.log(`SKIP ${n}: already in the backup`); continue; }
      say(`move ${n}`);
      if (apply) await sftp.rename(`${root}/${n}`, to);
    }
    console.log(`${move.length} items ${apply ? 'moved' : 'to move'}; kept: ${[...KEEP].join(', ')} + the new site's files`);
  } else {
    for (const n of await names(bak)) {
      if (n === '.htaccess.wordpress') continue;
      if (await exists(`${root}/${n}`)) { console.log(`SKIP ${n}: public_html already has it`); continue; }
      say(`restore ${n}`);
      if (apply) await sftp.rename(`${bak}/${n}`, `${root}/${n}`);
    }
    if (await exists(`${bak}/.htaccess.wordpress`)) { say('restore .htaccess from .htaccess.wordpress'); if (apply) await sftp.writeFile(`${root}/.htaccess`, await sftp.readFile(`${bak}/.htaccess.wordpress`)); }
  }
}
try { await run(); } finally { end(); }
process.exit(process.exitCode || 0);

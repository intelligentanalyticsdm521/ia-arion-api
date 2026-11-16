// scripts/ia-site-cutover/wp-backup.mjs: PRODUCTION host files. Saves a website's old WordPress aside so it can be
// restored. First written for intelligentanalyticsdm.com (Brandon's go, 15 Nov 2026: "we launch the new static
// site, save the old site to a backup so we can restore if needed"); since 16 Nov it takes any website on IA's
// Hostinger account (gap G11: rollinginitllc.com 19 Nov, then Midwest Ag, then Briarwood). The logic and every
// refusal: wpBackupPlan.mjs (tested in test/wp-backup-plan.test.js).
//
// Three phases, each a dry run unless --apply --confirm <the same domain>:
//   node scripts/ia-site-cutover/wp-backup.mjs before  --domain <d>   copy WordPress's .htaccess into the backup
//                                                    folder (the site keeps working; Publish now replaces .htaccess)
//   node scripts/ia-site-cutover/wp-backup.mjs after   --domain <d>   AFTER Publish now: move every WordPress file
//                                                    and folder into the backup folder (a rename on the same disk;
//                                                    nothing is deleted). The new site's own files (its manifest)
//                                                    and the kept names stay.
//   node scripts/ia-site-cutover/wp-backup.mjs restore --domain <d>   put the moved items back (and the .htaccess)
// Options: --keep a,b (more names kept in public_html; "wp-content/uploads" keeps that folder while the rest of
// wp-content moves), --folder wp-legacy-YYYYMMDD (default: today's for before; the one that is there for after and
// restore).
//
// Backup folder: /home/<user>/domains/<domain>/wp-legacy-<yyyymmdd> (outside public_html, so it is never served).
// Always kept in public_html: .well-known, staging, the new site; intelligentanalyticsdm.com also portal,
// iadm-template-lab, .private. The database is never touched.

import { parseArgs, runPhase } from './wpBackupPlan.mjs';
import { MANIFEST_FILE } from '../../lib/sitePublish/manifest.js';

let plan;
try { plan = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }

const { SecretClient } = await import('@azure/keyvault-secrets');
const { AzureCliCredential } = await import('@azure/identity');
const { connectSftp } = await import('../../lib/sitePublish/targets/sftp.js');
const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');

const kv = new SecretClient('https://kv-iadm-prod.vault.azure.net/', new AzureCliCredential());
const get = async (n) => (await kv.getSecret(n)).value;
const [host, port, username, key] = await Promise.all(['ARION-HOSTINGER-SSH-HOST', 'ARION-HOSTINGER-SSH-PORT', 'ARION-HOSTINGER-SSH-USER', 'ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM'].map(get));
const { sftp, end } = await connectSftp({ host, port: Number(port || 22), username, privateKey: rehydratePem(key) });

const io = {
  user: username,
  list: async (d) => (await sftp.readdir(d)).map((x) => x.filename).filter((n) => n !== '.' && n !== '..').sort(),
  isDir: async (p) => { try { const s = await sftp.stat(p); return typeof s.isDirectory === 'function' ? s.isDirectory() : !!s.isDirectory; } catch { return null; } },
  readFile: (p) => sftp.readFile(p),
  writeFile: (p, buf) => sftp.writeFile(p, buf),
  rename: (a, b) => sftp.rename(a, b),
  mkdir: (p) => sftp.mkdir(p),
  log: (s) => console.log(s),
};

try {
  console.log(`${plan.apply ? 'APPLY' : 'DRY RUN'} ${plan.phase} ${plan.domain} (keep: ${plan.keep.join(', ')})`);
  await runPhase(plan, io, { manifestFile: MANIFEST_FILE });
  if (!plan.apply) console.log(`dry run: add --apply --confirm ${plan.domain}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
} finally { end(); }
process.exit(process.exitCode || 0);

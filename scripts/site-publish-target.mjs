// scripts/site-publish-target.mjs — IA staff set where a site publishes
// (arion.site_publish_target), per environment. The credential is given as a
// REFERENCE only (kv:<Key Vault secret name>, or env:<NAME> on dev); a value
// is refused. Dry run by default; --apply writes. Targets the database in
// this repo's .env (local dev unless the environment says otherwise).
//
//   node scripts/site-publish-target.mjs --site <site id> --env production|staging --kind sftp
//        --host <host> --port 22 --user <user> --secret kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM
//        --root /home/<user>/domains/<domain>/public_html --url https://<domain>/ [--switch swap|folder] [--mode static] --apply
//   node scripts/site-publish-target.mjs --site <id> --env production --kind wordpress [--mode wordpress] --apply
//   node scripts/site-publish-target.mjs --site <id> --env staging --kind folder --root <folder name> --apply   (dev)

import 'dotenv/config';
import { getServicesPool } from '../db/servicesPool.js';
import sql from 'mssql';
import { upsertTarget, setPublishMode, listTargets } from '../lib/sitePublish/store.js';
import { generateSiteToken, hashSiteToken } from '../lib/siteToken.js';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const apply = args.includes('--apply');

const t = {
  siteId: flag('site'), env: flag('env'), kind: flag('kind'), host: flag('host'), port: flag('port') ? Number(flag('port')) : null,
  username: flag('user'), secretRef: flag('secret'), rootPath: flag('root'), publicUrl: flag('url'), switchMode: flag('switch') || 'swap',
};
const mode = flag('mode');

const problems = [];
if (!/^[0-9a-f-]{36}$/i.test(t.siteId || '')) problems.push('--site <site id>');
if (!['production', 'staging'].includes(t.env)) problems.push('--env production|staging');
if (!['sftp', 'wordpress', 'folder'].includes(t.kind)) problems.push('--kind sftp|wordpress|folder');
if (t.env === 'staging' && t.kind === 'wordpress') problems.push('--env staging --kind wordpress is refused: a WordPress target writes to the live website (no WordPress staging yet)');
if (t.kind === 'sftp' && (!t.host || !t.username || !t.rootPath)) problems.push('sftp needs --host --user --root');
// Git Bash turns /www/html into C:/Program Files/Git/www/html unless MSYS_NO_PATHCONV=1 (found on dev 22 Oct 2026).
if (t.kind === 'sftp' && t.rootPath && !/^\/[^:]*$/.test(t.rootPath)) problems.push(`--root must be the host's own path, starting with / (got ${t.rootPath}; on Git Bash run with MSYS_NO_PATHCONV=1)`);
if (t.secretRef && !/^(kv|env):[A-Za-z0-9_-]+$/.test(t.secretRef)) problems.push('--secret must be a reference: kv:<name> or env:<NAME>, never the credential');
if (t.kind === 'sftp' && !t.secretRef) problems.push('sftp needs --secret kv:<name> (or env:<NAME> on dev)');
if (mode && !['static', 'wordpress'].includes(mode)) problems.push('--mode static|wordpress');
if (problems.length) { console.error(`Missing or wrong: ${problems.join('; ')}`); process.exit(2); }

const pool = await getServicesPool();
console.log('target:', { ...t, secretRef: t.secretRef ? `${t.secretRef.split(':')[0]}:<named>` : null }, mode ? `mode=${mode}` : '');
if (!apply) { console.log('dry run (add --apply to write)'); process.exit(0); }
await upsertTarget(pool, t);
if (mode) await setPublishMode(pool, t.siteId, mode);
// A static site's forms post to our public route, which signs their stamp and
// attaches the site's token server side: a site without one gets one now (a
// WordPress site's plugin already holds its own).
if (t.kind !== 'wordpress') {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, t.siteId).query('SELECT site_token_raw FROM arion.site WHERE site_id = @siteId');
  if (r.recordset[0] && !r.recordset[0].site_token_raw) {
    const raw = generateSiteToken();
    await pool.request().input('siteId', sql.UniqueIdentifier, t.siteId).input('raw', sql.NVarChar(200), raw).input('hash', sql.NVarChar(64), hashSiteToken(raw))
      .query('UPDATE arion.site SET site_token_raw = @raw, site_token_hash = @hash, site_token_last_rotated = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND site_token_raw IS NULL');
    console.log('the site had no token for its forms; one was made');
  }
}
console.log('written:', (await listTargets(pool, t.siteId)).map((r) => `${r.env}:${r.kind}@${r.host || r.root_path}`).join(', '));
process.exit(0);

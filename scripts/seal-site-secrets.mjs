#!/usr/bin/env node
/**
 * seal-site-secrets.mjs — seal the website credentials already stored in clear
 * (D-ARION-SITE-PLAINTEXT-SECRETS, 7 Dec 2026).
 *
 * arion.site.site_token_raw (the token sent to the IA plugin) and
 * arion.site.wp_app_password_ref (a WordPress application password) held clear
 * text. New values are sealed by lib/siteSecretsAtRest.js once the server holds
 * SITE_SECRET_KEY; this script rewrites the rows stored before that, in place:
 * the clear text is replaced by enc:v1:<iv>:<tag>:<ciphertext>.
 *
 *   node scripts/seal-site-secrets.mjs                        dry run: every site with a stored value, by shape
 *   node scripts/seal-site-secrets.mjs --apply                seal every clear value
 *   node scripts/seal-site-secrets.mjs --apply --site <id>    one site only
 *   node scripts/seal-site-secrets.mjs --unseal               ROLLBACK: write the clear values back (needs the key)
 *   ... --confirm-server <sql host>                           required for any server other than localhost
 *   ... --skip-domain a.com,b.com                             leave these websites' rows exactly as they are (listed as skipped)
 *   ... --prod                                                also refuse unless the target proves to be production
 *                                                             (scripts/_diag_prod_guard.mjs assertProd)
 *
 * It prints, per site, ONLY the site_id, the tenant_id, the domain and the shape
 * of each column (legacy = clear, sealed, reference = a kv:/env: name, empty).
 * It never prints a value, sealed or not. --apply and --unseal refuse to run
 * without SITE_SECRET_KEY. Each value is rewritten in its own transaction: the
 * row is locked and re-read, sealed (or opened), checked to round-trip to the
 * same value, written only if it still holds the value that was read, read back
 * and checked again, and only then committed. Running --apply twice seals
 * nothing the second time (0 legacy).
 *
 * PRODUCTION ORDER (the operator; nothing here runs them; Brandon approves):
 *   1. Migration 183 (db/migrations/183_room_for_sealed_site_secrets.sql): both
 *      columns 512 characters wide. This script checks the width and refuses a
 *      value that would not fit.
 *   2. Deploy arion-api AND arion-func with the readers (both accept clear and
 *      sealed values; with no key set nothing changes).
 *   3. Key Vault secret ARION-SITE-SECRET-KEY = 32 random bytes, base64, made
 *      and written straight into the vault; app setting SITE_SECRET_KEY as a Key
 *      Vault reference on app-arion-api-prod AND func-iadm-arion-prod; restart both.
 *   4. dry run -> one site --apply -> check that site's plugin connection -> --apply
 *      -> dry run again shows 0 legacy.
 *   5. If the key is ever lost, sealed values cannot be opened: each site's
 *      token is re-issued (plugin reconnect) and each app password re-made.
 *      Never delete or rotate the secret without --unseal (or re-sealing) first.
 */
import sql from 'mssql';
import { pathToFileURL } from 'node:url';
import { seal, open, isSealed, siteSecretKey } from '../lib/siteSecretsAtRest.js';

/** The two columns that hold a website credential. A fixed list: these names go into SQL text. */
export const SECRET_COLUMNS = ['site_token_raw', 'wp_app_password_ref'];
const SHORT = { site_token_raw: 'token', wp_app_password_ref: 'app_password' };
const TABLE_RE = /^[a-z_]+\.[a-z_]+$/i;
const REF_RE = /^(kv|env):[A-Za-z0-9_-]+$/;

export function shapeOf(value) {
  if (value === null || value === undefined || !String(value).trim()) return 'empty';
  const v = String(value);
  if (isSealed(v)) return 'sealed';
  if (REF_RE.test(v)) return 'reference';
  return 'legacy';
}

/** A refusal this script raised itself: its words are plain and safe to print. */
class SealRefused extends Error {}

/** One value, one transaction. mode 'seal' | 'unseal'. Returns 'done' | 'skipped' | a plain failure sentence. */
async function rewriteOne(pool, { table, siteId, column, width, env, mode }) {
  const want = mode === 'seal' ? 'legacy' : 'sealed';
  const tx = pool.transaction();
  await tx.begin();
  try {
    const cur = (await tx.request()
      .input('s', sql.UniqueIdentifier, siteId)
      .query(`SELECT ${column} AS v FROM ${table} WITH (UPDLOCK, ROWLOCK) WHERE site_id = @s`)).recordset[0];
    if (!cur || shapeOf(cur.v) !== want) { await tx.rollback(); return 'skipped'; }
    const before = String(cur.v);
    let after;
    if (mode === 'seal') {
      after = seal(before, env);
      if (open(after, env) !== before) throw new SealRefused('the sealed value did not open back to the same value');
    } else {
      after = open(before, env);
      if (!after || isSealed(after)) throw new SealRefused('the sealed value did not open');
    }
    if (width && after.length > width) throw new SealRefused(`the new value is longer than the column (${width} characters); apply migration 183 first`);
    const upd = await tx.request()
      .input('s', sql.UniqueIdentifier, siteId)
      .input('old', sql.NVarChar(sql.MAX), before)
      .input('new', sql.NVarChar(sql.MAX), after)
      .query(`UPDATE ${table} SET ${column} = @new WHERE site_id = @s AND ${column} = @old`);
    if ((upd.rowsAffected?.[0] ?? 0) !== 1) throw new SealRefused('the row changed while it was being rewritten');
    const back = (await tx.request()
      .input('s', sql.UniqueIdentifier, siteId)
      .query(`SELECT ${column} AS v FROM ${table} WHERE site_id = @s`)).recordset[0]?.v;
    const clearBack = mode === 'seal' ? open(back, env) : back;
    const clearBefore = mode === 'seal' ? before : after;
    if (back !== after || clearBack !== clearBefore) throw new SealRefused('the value read back did not match');
    await tx.commit();
    return 'done';
  } catch (err) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    // Never the driver's own message: a SQL truncation error can quote the value.
    if (err instanceof SealRefused) return `not changed: ${err.message}`;
    if (err?.code === 'site_secret_unreadable') return 'not changed: the sealed value could not be opened with this key';
    const num = Number.isInteger(err?.number) ? ` (database error ${err.number})` : '';
    return `not changed: the database refused the write for site_id=${siteId}${num}`;
  }
}

/**
 * The whole run against a pool. Prints through `out`; never a value.
 * mode: 'dry' | 'seal' | 'unseal'. Returns { rows, legacy, sealed, reference, empty, changed, failed, domains }.
 */
export async function runSeal({ pool, env = process.env, mode = 'dry', siteId = null, skipDomains = [], table = 'arion.site', out = console.log }) {
  const skip = new Set(skipDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean));
  if (!TABLE_RE.test(table)) throw new Error('bad table name');
  if (!['dry', 'seal', 'unseal'].includes(mode)) throw new Error('bad mode');
  if (mode !== 'dry' && !siteSecretKey(env)) throw new Error('Refusing: SITE_SECRET_KEY is not set, so there is nothing to seal or open with.');

  const widths = (await pool.request().query(
    `SELECT COL_LENGTH('${table}', 'site_token_raw') / 2 AS token, COL_LENGTH('${table}', 'wp_app_password_ref') / 2 AS app_password`)).recordset[0] || {};
  const req = pool.request();
  if (siteId) req.input('site', sql.UniqueIdentifier, siteId);
  const rows = (await req.query(`
    SELECT site_id, tenant_id, domain, site_token_raw, wp_app_password_ref
      FROM ${table}
     WHERE (site_token_raw IS NOT NULL OR wp_app_password_ref IS NOT NULL)
       ${siteId ? 'AND site_id = @site' : ''}
     ORDER BY tenant_id, site_id`)).recordset;

  const summary = { rows: rows.length, legacy: 0, sealed: 0, reference: 0, empty: 0, changed: 0, failed: 0, byColumn: {}, appPasswordDomains: [] };
  for (const c of SECRET_COLUMNS) summary.byColumn[SHORT[c]] = { legacy: 0, sealed: 0, reference: 0, empty: 0 };
  const label = { dry: 'Dry run', seal: 'APPLY (seal)', unseal: 'ROLLBACK (unseal)' }[mode];
  out(`${label}: ${rows.length} site(s) with a stored website credential${siteId ? ' (one site asked for)' : ''}. Column widths: token ${widths.token ?? '?'}, app_password ${widths.app_password ?? '?'} characters.`);
  summary.skipped = [];
  for (const row of rows) {
    if (skip.has(String(row.domain || '').toLowerCase())) {
      summary.skipped.push(row.domain);
      out(`site_id=${row.site_id} tenant_id=${row.tenant_id} domain=${row.domain} SKIPPED (asked to leave it as it is)`);
      continue;
    }
    const shapes = SECRET_COLUMNS.map((c) => [c, shapeOf(row[c])]);
    for (const [c, s] of shapes) { summary[s] += 1; summary.byColumn[SHORT[c]][s] += 1; }
    if (shapeOf(row.wp_app_password_ref) !== 'empty') summary.appPasswordDomains.push(row.domain || '(no domain)');
    const results = [];
    if (mode !== 'dry') {
      for (const [column, s] of shapes) {
        if (s !== (mode === 'seal' ? 'legacy' : 'sealed')) continue;
        const width = column === 'site_token_raw' ? widths.token : widths.app_password;
        const r = await rewriteOne(pool, { table, siteId: row.site_id, column, width, env, mode });
        if (r === 'done') summary.changed += 1;
        else if (r !== 'skipped') summary.failed += 1;
        results.push(`${SHORT[column]} ${r === 'done' ? (mode === 'seal' ? 'sealed' : 'unsealed') : r}`);
      }
    }
    out(`site_id=${row.site_id} tenant_id=${row.tenant_id} domain=${row.domain || '(none)'} ${shapes.map(([c, s]) => `${SHORT[c]}=${s}`).join(' ')}${results.length ? ` -> ${results.join(', ')}` : ''}`);
  }
  const bc = summary.byColumn;
  out(`By column: token legacy ${bc.token.legacy}, sealed ${bc.token.sealed}; app_password legacy ${bc.app_password.legacy}, sealed ${bc.app_password.sealed}, reference ${bc.app_password.reference}.`);
  if (mode === 'dry') out(`Dry run: nothing changed. ${summary.legacy} clear value(s) would be sealed; ${summary.sealed} already sealed.`);
  else out(`Done: ${summary.changed} value(s) ${mode === 'seal' ? 'sealed' : 'unsealed'}, ${summary.failed} not changed. Before this run: ${summary.legacy} legacy, ${summary.sealed} sealed.`);
  return summary;
}

/* ── command line ───────────────────────────────────────────────────────── */

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(argv) {
  await import('dotenv/config');
  const stop = (sentence) => { console.error(sentence); process.exit(1); };
  const arg = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  const apply = argv.includes('--apply');
  const unseal = argv.includes('--unseal');
  if (apply && unseal) stop('Give --apply or --unseal, not both.');
  const mode = apply ? 'seal' : unseal ? 'unseal' : 'dry';
  const siteId = arg('site');
  if (argv.includes('--site') && (!siteId || !GUID_RE.test(siteId))) stop('Give --site a site_id.');

  let key;
  try { key = siteSecretKey(process.env); } catch { stop('SITE_SECRET_KEY is set but is not 32 bytes of base64. Nothing was read or changed.'); }
  if (mode !== 'dry' && !key) stop('Refusing: SITE_SECRET_KEY is not set, so there is nothing to seal or open with. Nothing was changed.');

  const server = String(process.env.SERVICES_SQL_SERVER || process.env.SQL_SERVER || '').split(',')[0].trim();
  const isLocal = /^(localhost|127\.0\.0\.1|\(local\))$/i.test(server);
  if (!isLocal && arg('confirm-server') !== server) {
    stop(`This would read${mode !== 'dry' ? ' and rewrite' : ''} the website credentials on ${server || 'an unknown server'}. Re-run with --confirm-server ${server || '<host>'} if that is what you mean.`);
  }

  const { getServicesPool } = await import('../db/servicesPool.js');
  const pool = await getServicesPool();
  const t = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS srv, SUSER_SNAME() AS login')).recordset[0];
  if (argv.includes('--prod')) {
    const { assertProd } = await import('./_diag_prod_guard.mjs');
    await assertProd(pool);
  } else {
    console.log(`target: db=${t.db} server=${t.srv} login=${t.login}`);
  }
  const skipDomains = String(arg('skip-domain') || '').split(',').filter(Boolean);
  if (argv.includes('--skip-domain') && !skipDomains.length) stop('Give --skip-domain one or more domains, comma separated.');
  const summary = await runSeal({ pool, env: process.env, mode, siteId, skipDomains });
  process.exit(summary.failed ? 2 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => { console.error(`The run stopped on an error before it finished (${err?.code || err?.name || 'error'}). Rows rewritten so far stay rewritten; run it again.`); process.exit(1); });
}

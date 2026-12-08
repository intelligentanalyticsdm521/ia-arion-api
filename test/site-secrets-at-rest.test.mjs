// The website's own credentials, sealed at rest (D-ARION-SITE-PLAINTEXT-SECRETS, 7 Dec 2026).
//
// lib/siteSecretsAtRest.js seals arion.site.site_token_raw and
// arion.site.wp_app_password_ref under SITE_SECRET_KEY, reads clear legacy
// values as they are, and fails closed on a sealed value it cannot open.
// scripts/seal-site-secrets.mjs rewrites the clear rows (and back, for a
// rollback). Every value here is made up; no database, no network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  seal, open, isSealed, siteSecretKey, forStore, siteToken, wpAppPassword, wpBasicAuth, hasSiteToken, hasWpAppPassword,
  legacyReads, resetLegacyReads, resetStoreWarning, SiteSecretUnreadable, SEALED_PREFIX,
} from '../lib/siteSecretsAtRest.js';
import { buildPluginAuth } from '../lib/pluginClient.js';
import { runSeal, shapeOf } from '../scripts/seal-site-secrets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = () => crypto.randomBytes(32).toString('base64');
const TOKEN = 'ab'.repeat(64); // the shape generateSiteToken makes: 128 hex characters
const APP_PW = 'made-up-admin:abcd EFGH ijkl MNOP qrst UVWX';

test('seal and open round-trip; the sealed value names neither secret', () => {
  const env = { SITE_SECRET_KEY: KEY() };
  for (const v of [TOKEN, APP_PW]) {
    const s = seal(v, env);
    assert.ok(s.startsWith(SEALED_PREFIX));
    assert.ok(!s.includes(v));
    assert.equal(open(s, env), v);
    assert.notEqual(seal(v, env), s, 'a fresh iv each time');
  }
  assert.ok(seal(TOKEN, env).length <= 512, 'a sealed site token fits the widened column');
  assert.ok(seal(TOKEN, env).length > 200, 'and would not have fit the old 200-character parameter');
});

test('a clear (legacy) value is read as it is and counted', () => {
  resetLegacyReads();
  assert.equal(open(TOKEN, {}), TOKEN);
  assert.equal(siteToken({ site_token_raw: TOKEN }, {}), TOKEN);
  assert.equal(legacyReads(), 2);
  assert.equal(open(null, {}), null);
  assert.equal(open('  ', {}), null);
  assert.equal(siteToken(null), null);
});

test('a sealed value fails closed: no key, a wrong key, a bad key, a tampered or shortened tag', () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const s = seal(TOKEN, env);
  assert.throws(() => open(s, {}), SiteSecretUnreadable);
  assert.throws(() => open(s, { SITE_SECRET_KEY: KEY() }), SiteSecretUnreadable);
  assert.throws(() => open(s, { SITE_SECRET_KEY: 'not-a-key' }), SiteSecretUnreadable);
  const [iv, tag, ct] = s.slice(SEALED_PREFIX.length).split(':');
  const flipped = Buffer.from(ct, 'base64'); flipped[0] ^= 1;
  assert.throws(() => open(`${SEALED_PREFIX}${iv}:${tag}:${flipped.toString('base64')}`, env), SiteSecretUnreadable);
  const shortTag = Buffer.from(tag, 'base64').subarray(0, 8).toString('base64');
  assert.throws(() => open(`${SEALED_PREFIX}${iv}:${shortTag}:${ct}`, env), SiteSecretUnreadable);
  assert.throws(() => open(`${SEALED_PREFIX}${iv}:${tag}`, env), SiteSecretUnreadable);
  assert.throws(() => siteSecretKey({ SITE_SECRET_KEY: Buffer.alloc(16).toString('base64') }), SiteSecretUnreadable);
});

test('forStore seals when the key is set, and stores clear with one warning when it is not', () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const stored = forStore(TOKEN, env);
  assert.ok(isSealed(stored));
  assert.equal(open(stored, env), TOKEN);
  resetStoreWarning();
  const warned = [];
  const log = { warn: (m) => warned.push(m) };
  assert.equal(forStore(TOKEN, {}, log), TOKEN);
  assert.equal(forStore(TOKEN, {}, log), TOKEN);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /SITE_SECRET_KEY is unset/);
  assert.ok(!warned[0].includes(TOKEN));
  assert.equal(forStore(null, env), null);
});

test('the plugin client sends the CLEAR token and app password from a sealed row', () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const before = process.env.SITE_SECRET_KEY;
  process.env.SITE_SECRET_KEY = env.SITE_SECRET_KEY;
  try {
    const row = { site_id: 's1', domain: 'fernbrook.invalid', site_token_raw: seal(TOKEN, env), wp_app_password_ref: seal(APP_PW, env) };
    const auth = buildPluginAuth(row);
    assert.equal(auth.ok, true);
    assert.equal(auth.headers['X-Arion-Site-Token'], TOKEN);
    assert.equal(auth.headers.Authorization, 'Basic ' + Buffer.from(APP_PW).toString('base64'));
    assert.equal(wpBasicAuth(row), auth.headers.Authorization);
    assert.equal(wpAppPassword(row), APP_PW);
    // A legacy clear row still works the same way.
    const legacy = buildPluginAuth({ site_id: 's2', site_token_raw: TOKEN });
    assert.equal(legacy.headers['X-Arion-Site-Token'], TOKEN);
    // A row this server cannot open is refused, never sent as ciphertext.
    process.env.SITE_SECRET_KEY = KEY();
    const refused = buildPluginAuth(row);
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'site_secret_unreadable');
    assert.deepEqual(refused.headers, {});
    assert.equal(hasSiteToken(row), true, 'presence never opens');
    assert.equal(hasWpAppPassword(row), true);
  } finally {
    if (before === undefined) delete process.env.SITE_SECRET_KEY; else process.env.SITE_SECRET_KEY = before;
  }
});

/* ── the rewrite script, against an in-memory table ─────────────────────── */

function fakePool(rows, { widths = { token: 512, app_password: 512 } } = {}) {
  const table = new Map(rows.map((r) => [r.site_id, { ...r }]));
  const request = () => {
    const p = {};
    const r = {
      input(name, _type, value) { p[name] = value; return r; },
      async query(text) {
        if (/COL_LENGTH/.test(text)) return { recordset: [widths] };
        let m = text.match(/SELECT (site_token_raw|wp_app_password_ref) AS v FROM/);
        if (m) { const row = table.get(p.s); return { recordset: row ? [{ v: row[m[1]] }] : [] }; }
        m = text.match(/UPDATE arion\.site SET (site_token_raw|wp_app_password_ref) = @new WHERE site_id = @s AND \1 = @old/);
        if (m) {
          const row = table.get(p.s);
          if (!row || row[m[1]] !== p.old) return { rowsAffected: [0] };
          row[m[1]] = p.new; return { rowsAffected: [1] };
        }
        if (/FROM arion\.site\s+WHERE \(site_token_raw IS NOT NULL OR wp_app_password_ref IS NOT NULL\)/.test(text)) {
          return { recordset: [...table.values()].filter((x) => (x.site_token_raw || x.wp_app_password_ref) && (!p.site || x.site_id === p.site)).map((x) => ({ ...x })) };
        }
        throw new Error(`unexpected query: ${text}`);
      },
    };
    return r;
  };
  return {
    table,
    request,
    transaction: () => ({ begin: async () => {}, commit: async () => {}, rollback: async () => {}, request }),
  };
}

const SITE_A = '11111111-1111-1111-1111-111111111111';
const SITE_B = '22222222-2222-2222-2222-222222222222';
const T = '33333333-3333-3333-3333-333333333333';

test('the rewrite script: dry run changes nothing and prints no value; apply seals; a second apply finds 0 legacy; unseal rolls back', async () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const pool = fakePool([
    { site_id: SITE_A, tenant_id: T, domain: 'a.example', site_token_raw: TOKEN, wp_app_password_ref: APP_PW },
    { site_id: SITE_B, tenant_id: T, domain: 'b.example', site_token_raw: TOKEN.replace(/a/g, 'c'), wp_app_password_ref: 'kv:SOME-NAME' },
  ]);
  const lines = [];
  const out = (l) => lines.push(l);

  const dry = await runSeal({ pool, env: {}, mode: 'dry', out });
  assert.equal(dry.legacy, 3);
  assert.equal(dry.reference, 1);
  assert.deepEqual(dry.appPasswordDomains, ['a.example', 'b.example']);
  assert.equal(pool.table.get(SITE_A).site_token_raw, TOKEN, 'dry run wrote nothing');
  for (const l of lines) { assert.ok(!l.includes(TOKEN) && !l.includes('abcd EFGH'), l); }

  await assert.rejects(runSeal({ pool, env: {}, mode: 'seal', out }), /SITE_SECRET_KEY is not set/);

  const applied = await runSeal({ pool, env, mode: 'seal', out });
  assert.equal(applied.changed, 3);
  assert.equal(applied.failed, 0);
  const a = pool.table.get(SITE_A);
  assert.ok(isSealed(a.site_token_raw) && isSealed(a.wp_app_password_ref));
  assert.equal(open(a.site_token_raw, env), TOKEN);
  assert.equal(open(a.wp_app_password_ref, env), APP_PW);
  assert.equal(pool.table.get(SITE_B).wp_app_password_ref, 'kv:SOME-NAME', 'a reference is not a secret and is left alone');
  for (const l of lines) { assert.ok(!l.includes(TOKEN) && !l.includes('abcd EFGH'), l); }

  const again = await runSeal({ pool, env, mode: 'seal', out });
  assert.equal(again.legacy, 0);
  assert.equal(again.changed, 0);

  const wrongKey = await runSeal({ pool, env: { SITE_SECRET_KEY: KEY() }, mode: 'unseal', out });
  assert.equal(wrongKey.changed, 0);
  assert.equal(wrongKey.failed, 3);
  assert.ok(isSealed(pool.table.get(SITE_A).site_token_raw), 'a wrong key changes nothing');

  const back = await runSeal({ pool, env, mode: 'unseal', out });
  assert.equal(back.changed, 3);
  assert.equal(pool.table.get(SITE_A).site_token_raw, TOKEN);
  assert.equal(pool.table.get(SITE_A).wp_app_password_ref, APP_PW);
});

test('the rewrite script leaves a skipped website exactly as it is', async () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const pool = fakePool([
    { site_id: SITE_A, tenant_id: T, domain: 'Client.example', site_token_raw: TOKEN, wp_app_password_ref: null },
    { site_id: SITE_B, tenant_id: T, domain: 'ours.example', site_token_raw: TOKEN, wp_app_password_ref: null },
  ]);
  const r = await runSeal({ pool, env, mode: 'seal', skipDomains: ['client.example'], out: () => {} });
  assert.deepEqual(r.skipped, ['Client.example']);
  assert.equal(pool.table.get(SITE_A).site_token_raw, TOKEN);
  assert.ok(isSealed(pool.table.get(SITE_B).site_token_raw));
});

test('the rewrite script refuses a value that would not fit the column (migration 183 not applied)', async () => {
  const env = { SITE_SECRET_KEY: KEY() };
  const pool = fakePool([{ site_id: SITE_A, tenant_id: T, domain: 'a.example', site_token_raw: TOKEN, wp_app_password_ref: null }], { widths: { token: 200, app_password: 200 } });
  const lines = [];
  const r = await runSeal({ pool, env, mode: 'seal', out: (l) => lines.push(l) });
  assert.equal(r.failed, 1);
  assert.equal(pool.table.get(SITE_A).site_token_raw, TOKEN);
  assert.ok(lines.some((l) => /apply migration 183 first/.test(l)));
});

test('shapes', () => {
  assert.equal(shapeOf(null), 'empty');
  assert.equal(shapeOf(''), 'empty');
  assert.equal(shapeOf(TOKEN), 'legacy');
  assert.equal(shapeOf('kv:ARION-SITE-X'), 'reference');
  assert.equal(shapeOf(`${SEALED_PREFIX}x:y:z`), 'sealed');
});

/* ── the guard: every read goes through the helper, every write seals ───── */

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : jsFiles(p);
    return /\.(m?js)$/.test(e.name) ? [p] : [];
  });
}
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const READ_RE = /(\?\.|\.)\s*(site_token_raw|wp_app_password_ref)\b|\[\s*['"`](site_token_raw|wp_app_password_ref)['"`]\s*\]|\{[^}]*\b(site_token_raw|wp_app_password_ref)\b[^}]*\}\s*=[^=]/;
const WRITE_RE = /\b(site_token_raw|wp_app_password_ref)\s*=\s*@|INSERT INTO arion\.site[\s\S]{0,300}\b(site_token_raw|wp_app_password_ref)\b/;

test('no file in lib/, routes/, workers/ or middleware/ reads the two columns except through lib/siteSecretsAtRest.js', () => {
  const HOME = path.join(ROOT, 'lib', 'siteSecretsAtRest.js');
  const files = ['lib', 'routes', 'workers', 'middleware'].filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => jsFiles(path.join(ROOT, d)));
  assert.ok(files.length > 50, 'the scan reached the code');
  const offenders = [];
  for (const f of files) {
    if (f === HOME) continue;
    const code = stripComments(fs.readFileSync(f, 'utf8'));
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    code.split('\n').forEach((line, k) => { if (READ_RE.test(line)) offenders.push(`${rel}:${k + 1} reads a website credential directly (use siteToken / wpAppPassword / wpBasicAuth / hasSiteToken / hasWpAppPassword)`); });
    if (WRITE_RE.test(code) && !/forStore( as \w+)? \}? ?from '[./]*(lib\/)?siteSecretsAtRest\.js'|import \{[^}]*forStore[^}]*\} from '[./]*(lib\/)?siteSecretsAtRest\.js'/.test(code)) {
      offenders.push(`${rel} writes a website credential without importing forStore from lib/siteSecretsAtRest.js`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the guard catches a direct read and a write that skips the seal', () => {
  for (const line of ["const t = site.site_token_raw;", "h = row?.wp_app_password_ref", "x = s['site_token_raw']", "const { site_token_raw } = row;"]) {
    assert.ok(READ_RE.test(stripComments(line)), line);
  }
  for (const line of ["// site.site_token_raw in a comment", "/** `arion.site.wp_app_password_ref` in a doc comment */", "const q = 'SELECT site_token_raw FROM arion.site';", "{ wp_app_password_ref: creds }"]) {
    assert.ok(!READ_RE.test(stripComments(line)), line);
  }
  assert.ok(WRITE_RE.test('UPDATE arion.site SET site_token_raw = @raw'));
});

test('the known writers seal what they store', () => {
  const uses = {
    'routes/arion/addWebsite.js': /\.input\('raw', sql\.NVarChar\(512\), sealSiteSecret\(raw\)\)/,
    'routes/submit.js': /\.input\('tokenRaw', sql\.NVarChar\(512\), sealSiteSecret\(rawToken\)\)/,
    'lib/websiteBuilder/staticHost.js': /\.input\('raw', sql\.NVarChar\(512\), sealSiteSecret\(raw\)\)/,
    'lib/pluginClient.js': /token = siteToken\(site\);[\s\S]*basic = wpBasicAuth\(site\);/,
    'routes/publicForms.js': /signStamp\(siteToken\(site\)[\s\S]*req\.headers\['x-arion-site-token'\] = siteToken\(site\)/,
  };
  for (const [file, re] of Object.entries(uses)) assert.match(fs.readFileSync(path.join(ROOT, file), 'utf8'), re, file);
});

test('migration 183 widens both columns, guarded, and nothing else', () => {
  const sqlText = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '183_room_for_sealed_site_secrets.sql'), 'utf8');
  assert.match(sqlText, /ALTER TABLE arion\.site ALTER COLUMN site_token_raw NVARCHAR\(512\) NULL/);
  assert.match(sqlText, /ALTER TABLE arion\.site ALTER COLUMN wp_app_password_ref NVARCHAR\(512\) NULL/);
  assert.equal((sqlText.match(/BETWEEN 0 AND 1023/g) || []).length, 2);
  assert.doesNotMatch(sqlText.replace(/--.*$/gm, ''), /\b(DROP|DELETE|UPDATE|INSERT)\b/i);
});

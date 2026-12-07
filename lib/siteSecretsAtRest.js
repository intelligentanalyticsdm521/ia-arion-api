// lib/siteSecretsAtRest.js — a website's two credentials, sealed while they sit in the database.
//
// D-ARION-SITE-PLAINTEXT-SECRETS (7 Dec 2026): arion.site.site_token_raw (the
// token we send to the IA plugin as X-Arion-Site-Token, and sign public form
// stamps with) and arion.site.wp_app_password_ref (a WordPress application
// password, "user:password", sent as Basic auth) were stored in clear text.
//
// Neither can be reduced to a hash: we SEND both (a hash could only compare).
// The incoming direction already uses site_token_hash only (requireSiteToken,
// plugin.js, provisioning.js, sso.js), and this module does not touch it.
//
// Stored shape when sealed:  enc:v1:<base64 iv>:<base64 tag>:<base64 ciphertext>
// AES-256-GCM under SITE_SECRET_KEY (base64, 32 bytes). The cipher primitives and
// the shape are the ones the Google tokens already use (lib/gbpTokenAtRest.js,
// lib/audit/callers.js); only the key is its own. arion-func reads the same two
// columns with the same shape (src/shared/siteSecrets.js there).
//
// SHIPS BEFORE THE KEY EXISTS (as the Google token seal did):
//   - forStore: key set -> sealed; key unset -> the value as it is, with ONE
//     warning per process.
//   - open: an enc:v1: value is decrypted; a missing, malformed or wrong key, or
//     a tampered value, FAILS CLOSED (SiteSecretUnreadable). Ciphertext is never
//     handed back as if it were a credential. Any other non-empty value is a
//     legacy clear value: returned as it is and counted (legacyReads()), so the
//     code works before scripts/seal-site-secrets.mjs rewrites the rows.
//
// Every code read of the two columns in lib/ and routes/ goes through
// siteToken / wpAppPassword / hasSiteToken / hasWpAppPassword
// (test/site-secrets-at-rest.test.mjs fails on a direct property read), and
// every write of a value goes through forStore.

import { encryptSecret, decryptSecret } from './audit/callers.js';
import { reportSkip } from './configHealth.js';

export const SEALED_PREFIX = 'enc:v1:';
export const KEY_SETTING = 'SITE_SECRET_KEY';

export const UNREADABLE_WORDS = 'The saved connection details for this website could not be read on this server, so nothing was sent to the website.';
export const BAD_KEY_WORDS = 'The server setting that seals saved website connection details is not a valid key, so nothing was saved or read.';

export class SiteSecretUnreadable extends Error {
  constructor(message = UNREADABLE_WORDS) {
    super(message);
    this.name = 'SiteSecretUnreadable';
    this.code = 'site_secret_unreadable';
  }
}

/** The 32-byte key as base64, or null when unset. A set but malformed key throws (never treated as unset). */
export function siteSecretKey(env = process.env) {
  const raw = String(env[KEY_SETTING] || '').trim();
  if (!raw) return null;
  if (Buffer.from(raw, 'base64').length !== 32) throw new SiteSecretUnreadable(BAD_KEY_WORDS);
  return raw;
}

export function isSealed(value) {
  return typeof value === 'string' && value.startsWith(SEALED_PREFIX);
}

/** Clear value -> enc:v1:<iv>:<tag>:<ciphertext>. Requires the key. */
export function seal(value, env = process.env) {
  if (!value || typeof value !== 'string') throw new Error('A value is required to seal.');
  if (isSealed(value)) throw new Error('That value is already sealed.');
  const key = siteSecretKey(env);
  if (!key) throw new SiteSecretUnreadable(BAD_KEY_WORDS);
  const enc = encryptSecret(value, { AUDIT_CALLER_KEY: key });
  return `${SEALED_PREFIX}${enc.secret_iv}:${enc.secret_tag}:${enc.secret_ciphertext}`;
}

let legacyCount = 0;
/** How many clear (not yet sealed) values this process has read. */
export function legacyReads() { return legacyCount; }
export function resetLegacyReads() { legacyCount = 0; }

/** Stored value -> the clear value (or null when empty). enc:v1: is decrypted and fails closed; anything else is legacy. */
export function open(value, env = process.env) {
  if (value === null || value === undefined) return null;
  const v = String(value);
  if (!v.trim()) return null;
  if (!isSealed(v)) {
    legacyCount += 1;
    return v;
  }
  const parts = v.slice(SEALED_PREFIX.length).split(':');
  if (parts.length !== 3 || parts.some((p) => !p)) throw new SiteSecretUnreadable();
  // Pin a 12-byte iv and a 16-byte tag: GCM accepts a shortened tag otherwise.
  if (Buffer.from(parts[0], 'base64').length !== 12 || Buffer.from(parts[1], 'base64').length !== 16) throw new SiteSecretUnreadable();
  let key;
  try { key = siteSecretKey(env); } catch { throw new SiteSecretUnreadable(); }
  if (!key) throw new SiteSecretUnreadable();
  let clear;
  try {
    clear = decryptSecret({ secret_iv: parts[0], secret_tag: parts[1], secret_ciphertext: parts[2] }, { AUDIT_CALLER_KEY: key });
  } catch {
    throw new SiteSecretUnreadable();
  }
  if (!clear || isSealed(clear)) throw new SiteSecretUnreadable();
  return clear;
}

let warnedUnsealed = false;
/** For tests: let the once-per-process warning fire again. */
export function resetStoreWarning() { warnedUnsealed = false; }

/**
 * The value to WRITE to site_token_raw or wp_app_password_ref.
 * Key set -> sealed. Key unset -> the value as it is, and one warning per process.
 */
export function forStore(value, env = process.env, log = console) {
  if (!value) return null;
  if (siteSecretKey(env)) return seal(String(value), env);
  reportSkip(KEY_SETTING, 'a website token or WordPress app password was stored unsealed', { env });
  if (!warnedUnsealed) {
    warnedUnsealed = true;
    log.warn(`[site-secrets] ${KEY_SETTING} is unset: website tokens and WordPress app passwords are being stored unsealed. Set it and run scripts/seal-site-secrets.mjs.`);
  }
  return String(value);
}

/* ── Readers. Every read of the two columns in lib/ and routes/ is one of these. ── */

/** True when the row carries a site token (sealed or not). Never opens it. */
export function hasSiteToken(site) {
  return !!(site && site.site_token_raw);
}

/** True when the row carries a WordPress app password (sealed or not). Never opens it. */
export function hasWpAppPassword(site) {
  return !!(site && site.wp_app_password_ref);
}

/** The site token, opened. null when there is none. Fails closed (SiteSecretUnreadable). */
export function siteToken(site, env = process.env) {
  return site ? open(site.site_token_raw, env) : null;
}

/** The WordPress app password ("user:password"), opened. null when there is none. Fails closed. */
export function wpAppPassword(site, env = process.env) {
  return site ? open(site.wp_app_password_ref, env) : null;
}

/** "Basic <base64>" for the site's WordPress app password, or null when it has none. Fails closed. */
export function wpBasicAuth(site, env = process.env) {
  const pw = wpAppPassword(site, env);
  return pw ? 'Basic ' + Buffer.from(pw).toString('base64') : null;
}

export default {
  SEALED_PREFIX, KEY_SETTING, UNREADABLE_WORDS, BAD_KEY_WORDS, SiteSecretUnreadable, siteSecretKey, isSealed, seal, open,
  legacyReads, resetLegacyReads, forStore, resetStoreWarning, hasSiteToken, hasWpAppPassword, siteToken, wpAppPassword, wpBasicAuth,
};

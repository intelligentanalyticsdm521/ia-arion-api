// lib/formRobotCheck.js — the robot check on website forms: self-hosted
// ALTCHA (proof of work, MIT; Brandon, 22 Oct 2026), replacing Cloudflare
// Turnstile as the default. No keys per site, no domain lists, nothing to
// buy: our API issues a signed challenge, the visitor's browser works it out
// in the background (the altcha widget), and the answer is checked here.
//
// THE LIBRARY is ALTCHA's own server library (altcha-lib 2.6.0, v2), vendored
// in lib/vendor/altcha-lib (see SOURCE.txt there). Algorithm PBKDF2/SHA-256 in
// its deterministic mode (the counter is known to us, so checking an answer is
// one key derivation, not a search).
//
// THE KEY: ALTCHA_HMAC_KEY (production: a Key Vault reference to
// ALTCHA-HMAC-KEY on arion-api and LUMEN; dev: a local value). With no key the
// check is SKIPPED and logged once (the trap, time, rate and content checks
// still run), exactly as a missing Turnstile key was.
//
// ONCE EACH: an answer's challenge id is written to arion.form_robot_challenge
// (migration 092; LUMEN shares the table); a second use is "replayed".
//
// LUMEN's src/lib/formRobotCheck.js is the same logic over the same table.

import crypto from 'node:crypto';
import sql from 'mssql';
import { createChallenge, randomInt } from './vendor/altcha-lib/index.js';
import { deriveKey } from './vendor/altcha-lib/algorithms/pbkdf2.js';
import { verify, deriveHmacKeySecret } from './vendor/altcha-lib/frameworks/shared.js';
import { reportSkip } from './configHealth.js';

export const ALGORITHM = 'PBKDF2/SHA-256';
/** PBKDF2 iterations per try, and the range the answer is drawn from (about a second on a phone). */
export const COST = 2000;
export const COUNTER_MIN = 1000;
export const COUNTER_MAX = 3000;
/** How long a challenge can be answered. The widget fetches a new one when it expires. */
export const EXPIRES_SECONDS = 30 * 60;

export function hmacKey(env = process.env) {
  return String(env.ALTCHA_HMAC_KEY || '').trim();
}

let loggedNoKey = false;
/** For tests: forget that the missing-key line was printed. */
export function _resetRobotLogOnce() { loggedNoKey = false; }

/**
 * A new challenge for a form (the widget fetches it from our public route).
 * @returns {Promise<object|null>} null when no key is set (no robot check here)
 */
export async function issueChallenge({ env = process.env, nowMs = Date.now(), scope = null } = {}) {
  const key = hmacKey(env);
  if (!key) return null;
  return createChallenge({
    algorithm: ALGORITHM,
    cost: COST,
    counter: randomInt(COUNTER_MAX, COUNTER_MIN),
    deriveKey,
    hmacSignatureSecret: key,
    hmacKeySignatureSecret: await deriveHmacKeySecret(key),
    expiresAt: Math.floor(nowMs / 1000) + EXPIRES_SECONDS,
    data: { challengeId: crypto.randomUUID(), ...(scope ? { scope: String(scope).slice(0, 80) } : {}) },
  });
}

/** The challenge id an answer names (the signed data's id, else the nonce). */
function challengeIdOf(payload) {
  const p = payload?.challenge?.parameters || {};
  return String(p.data?.challengeId || p.nonce || '').slice(0, 128);
}

function parse(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(Buffer.from(String(raw), 'base64').toString('utf8')); } catch { return null; }
}

/**
 * The database's "once each": true when this call recorded the id (first use).
 * @param {object} pool  services pool
 */
export function dbOnceStore(pool, product = 'arion') {
  return async (id, expiresAtSec) => {
    try {
      await pool.request()
        .input('id', sql.NVarChar(128), id)
        .input('expires', sql.DateTimeOffset, new Date((expiresAtSec || Math.floor(Date.now() / 1000) + EXPIRES_SECONDS) * 1000))
        .input('product', sql.NVarChar(10), product)
        .query(`INSERT INTO arion.form_robot_challenge (challenge_id, expires_at, product) VALUES (@id, @expires, @product);
                IF ABS(CHECKSUM(NEWID())) % 50 = 0
                  DELETE TOP (500) FROM arion.form_robot_challenge WHERE expires_at < DATEADD(day, -1, SYSDATETIMEOFFSET());`);
      return true;
    } catch (e) {
      if (e?.number === 2601 || e?.number === 2627) return false;
      throw e;
    }
  };
}

/**
 * Check one submission's answer.
 * @param {{ raw: string|object|null, expected: boolean, env?: object, once: (id, expiresAtSec) => Promise<boolean>, log?: Function }} a
 * @returns {Promise<{ state: 'ok'|'failed'|'missing'|'replayed'|'expired'|'skipped'|'not_checked' }>}
 */
export async function checkSolution({ raw, expected, env = process.env, once, log = (...m) => console.warn(...m) }) {
  const key = hmacKey(env);
  if (!key) {
    reportSkip('ALTCHA_HMAC_KEY', 'a website form was taken without the robot check', { env });
    if (!loggedNoKey) {
      loggedNoKey = true;
      log('[formRobotCheck] ALTCHA_HMAC_KEY is not set: the robot check is SKIPPED (trap, time, rate and content checks still run). Logged once per process.');
    }
    return { state: 'skipped' };
  }
  if (!raw || (typeof raw === 'string' && !raw.trim())) return { state: expected ? 'missing' : 'not_checked' };
  const payload = parse(raw);
  if (!payload) return { state: 'failed' };
  let result;
  try {
    result = await verify(payload, deriveKey, key, await deriveHmacKeySecret(key));
  } catch {
    return { state: 'failed' };
  }
  if (result.error) return { state: result.verification?.expired ? 'expired' : 'failed' };
  const id = challengeIdOf(payload);
  if (!id) return { state: 'failed' };
  const first = await once(id, payload?.challenge?.parameters?.expiresAt);
  return { state: first ? 'ok' : 'replayed' };
}

export default { issueChallenge, checkSolution, dbOnceStore, hmacKey, ALGORITHM, COST, EXPIRES_SECONDS };

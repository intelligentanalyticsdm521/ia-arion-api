// lib/freeSites/signup.js — the ARION Free sign-up (PLAN_IDA_WORK 7.8 and 5.5;
// SCOPE_ARION_CATALOG_2026-11-10 evening amendment: "verified email plus the
// ALTCHA check at sign-up").
//
// Free has no payment, so nothing stands between a robot and a website on
// idasites.com except what is here:
//   1. the ALTCHA robot check (lib/formRobotCheck.js, the same self-hosted check
//      every website form uses; its answer is good once). Required: with no
//      ALTCHA_HMAC_KEY a production server refuses free sign-ups rather than
//      take them unchecked;
//   2. an email we can deliver to and that is not a throwaway inbox;
//   3. one free website per email, ever (and none for an email that already has
//      an ARION website); at most 5 tries an hour and 3 free websites a day from
//      one place (a hash of the caller's address; the address is never kept);
//   4. a VERIFIED EMAIL before anything goes live: the sign-up makes the
//      business, its website row and the owner's invitation, and sends the
//      sign-in email (Microsoft's sign-up sends a code to the address). The
//      website steps after it (routes/websiteBuild.js, signup door) refuse to
//      build or publish a free website until that sign-in exists.
//
// THE SAME SET-UP AS A PAID SIGN-UP: handleCheckoutCompleted (routes/onboarding/
// webhook.js) with the Free plan's metadata and a "free_" session id (the shape
// oliver-api already uses for a no-payment sign-up), so the business, the
// website row, the signup session the build steps read, ARION switched on, the
// owner's invitation and the sign-in email are made by the code that makes them
// today. Then the site is marked a free website (store.markFreeSite).

import crypto from 'node:crypto';
import { checkSolution, dbOnceStore, hmacKey } from '../formRobotCheck.js';
import { labelIssue } from './rules.js';
import * as FS from './store.js';
import { isLocalDatabase } from '../websiteBuilder/aiDevStub.js';

export const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/** Throwaway inboxes (FREE_SIGNUP_BLOCKED_EMAIL_DOMAINS adds more). */
export const THROWAWAY_DOMAINS = Object.freeze(new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', 'grr.la', '10minutemail.com', 'temp-mail.org',
  'tempmail.com', 'tempmailo.com', 'tempail.com', 'yopmail.com', 'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc',
  'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'burnermail.io', 'spamgourmet.com',
  'mailnesia.com', 'mailcatch.com', 'moakt.com', 'discard.email', 'tempinbox.com', 'mytemp.email', 'emailfake.com', 'inboxkitten.com',
]));

export const LIMITS = Object.freeze({ perSourceHour: 5, perSourceDay: 3 });

/**
 * The hidden field on the free sign-up and Report this site forms (owner, 16 Nov 2026:
 * "Can we avoid like robots accidentally clicking or spamming"). A person never sees it
 * (off screen, not in the tab order, autocomplete off); a robot that fills every box
 * fills it. Any value in it is a robot. The field name reads like a real box to a robot.
 */
export const TRAP_FIELD = 'company_website';

/** Did the hidden field get filled? Pure. */
export function trapFilled(value) {
  return value != null && String(value).trim() !== '';
}

export const WORDS = Object.freeze({
  email: 'Enter the email address you want to sign in with.',
  throwaway: 'Use an email address you keep. Throwaway inboxes cannot sign up.',
  robot: 'We could not confirm you are a person. Reload the page and try again.',
  robotOff: 'Free sign-up is not open right now. Please try again later.',
  hasSite: 'This email already has a website with us. Sign in to see it.',
  tooMany: 'Too many sign-ups from here. Please try again later.',
  taken: 'Another website has that address. Try another.',
});

/** The caller's address as a hash (never kept as it is). */
export function sourceHash(ip, env = process.env) {
  const salt = String(env.FREE_SITE_HASH_SALT || hmacKey(env) || 'free-sites');
  return crypto.createHmac('sha256', salt).update(String(ip || 'unknown')).digest('hex');
}

/** Is the email one we take? A code, or null. Pure. */
export function emailProblem(email, env = process.env) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 254) return 'email';
  const domain = e.split('@')[1];
  const extra = new Set(String(env.FREE_SIGNUP_BLOCKED_EMAIL_DOMAINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean));
  if (THROWAWAY_DOMAINS.has(domain) || extra.has(domain)) return 'throwaway';
  return null;
}

export const signupDeps = {
  store: FS,
  checkRobot: (a) => checkSolution(a),
  onceStore: (pool) => dbOnceStore(pool, 'arion'),
  handleCheckoutCompleted: async (pool, session) => (await import('../../routes/onboarding/webhook.js')).handleCheckoutCompleted(pool, session),
  readSignupSession: async (pool, sessionId) => {
    const sql = (await import('mssql')).default;
    const r = await pool.request().input('s', sql.NVarChar(200), sessionId).query('SELECT TOP 1 tenant_id, site_id FROM arion.signup_session WHERE stripe_session_id = @s');
    return r.recordset[0] || null;
  },
  claimLabel: async (pool, siteId, label) => {
    const sql = (await import('mssql')).default;
    try {
      await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('label', sql.NVarChar(63), label)
        .query('UPDATE arion.site SET free_address = @label, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId');
      return true;
    } catch (e) {
      if (e?.number === 2601 || e?.number === 2627) return false;
      throw e;
    }
  },
  labelTaken: async (pool, label) => {
    const sql = (await import('mssql')).default;
    const r = await pool.request().input('label', sql.NVarChar(63), label).query('SELECT TOP 1 1 AS x FROM arion.site WHERE free_address = @label');
    return !!r.recordset[0];
  },
  newSessionId: () => `free_${crypto.randomBytes(16).toString('hex')}`,
};

const refuse = (status, code, message) => ({ ok: false, status, code, message });

/**
 * One free sign-up.
 * @param {object} pool  services pool
 * @param {{ email, businessName?, label?, altcha, trap?, signupBrand?, ip }} input  (trap: the hidden field's value)
 * @returns {Promise<{ok: true, sessionId, tenantId, siteId, label: string|null} | {ok: false, status, code, message}>}
 */
export async function freeSignup(pool, input, { env = process.env } = {}, deps = signupDeps) {
  // The hidden field first: a robot that filled it gets the robot check's words and nothing is made or kept.
  if (trapFilled(input?.trap)) return refuse(400, 'ROBOT_CHECK_FAILED', WORDS.robot);
  const email = String(input?.email || '').trim().toLowerCase();
  const bad = emailProblem(email, env);
  if (bad) return refuse(400, bad === 'throwaway' ? 'EMAIL_THROWAWAY' : 'VALIDATION_ERROR', WORDS[bad]);
  const label = input?.label ? String(input.label).trim().toLowerCase() : null;
  if (label) {
    const issue = labelIssue(label);
    if (issue) return refuse(400, 'ADDRESS_NOT_ALLOWED', issue.reason);
  }

  // The robot check, required. A development copy without a key may skip it.
  const robot = await deps.checkRobot({ raw: input?.altcha || null, expected: true, env, once: deps.onceStore(pool) });
  const devSkip = robot.state === 'skipped' && String(env.NODE_ENV || '').toLowerCase() !== 'production' && isLocalDatabase(env);
  if (robot.state !== 'ok' && !devSkip) {
    return robot.state === 'skipped' ? refuse(503, 'SIGNUP_CLOSED', WORDS.robotOff) : refuse(400, 'ROBOT_CHECK_FAILED', WORDS.robot);
  }

  const hash = sourceHash(input?.ip, env);
  const counts = await deps.store.signupCounts(pool, { email, sourceHash: hash });
  if (counts.sourceHour >= LIMITS.perSourceHour || counts.sourceDay >= LIMITS.perSourceDay) {
    await deps.store.recordSignup(pool, { email, sourceHash: hash, outcome: 'refused' }).catch(() => {});
    return refuse(429, 'RATE_LIMITED', WORDS.tooMany);
  }
  if (counts.emailCreated > 0 || await deps.store.emailHasArionSite(pool, email)) {
    await deps.store.recordSignup(pool, { email, sourceHash: hash, outcome: 'refused' }).catch(() => {});
    return refuse(409, 'ALREADY_HAS_SITE', WORDS.hasSite);
  }
  if (label && await deps.labelTaken(pool, label)) return refuse(409, 'ADDRESS_TAKEN', WORDS.taken);

  const sessionId = deps.newSessionId();
  const signupBrand = input?.signupBrand === 'ia' ? 'ia' : 'ida';
  await deps.handleCheckoutCompleted(pool, {
    id: sessionId,
    metadata: { product: 'arion', signup_product: 'arion', arion_plan: 'lite', plan: 'lite', billing_cycle: 'monthly', signup_brand: signupBrand, free_site: '1' },
    customer: null,
    subscription: null,
    customer_email: email,
    customer_details: { email, name: String(input?.businessName || '').trim().slice(0, 200) || null },
  });
  const made = await deps.readSignupSession(pool, sessionId);
  if (!made?.site_id) throw new Error('the free sign-up did not make a website row');
  await deps.store.markFreeSite(pool, made.site_id);
  let claimed = null;
  if (label) claimed = (await deps.claimLabel(pool, made.site_id, label)) ? label : null;
  await deps.store.recordSignup(pool, { email, sourceHash: hash, sessionId, tenantId: made.tenant_id, siteId: made.site_id, outcome: 'created' });
  await deps.store.recordEvent(pool, { siteId: made.site_id, tenantId: made.tenant_id, kind: 'signup', reason: 'ARION Free sign-up', by: email, detail: { label: claimed, robot: robot.state } }).catch(() => {});
  return { ok: true, sessionId, tenantId: made.tenant_id, siteId: made.site_id, label: claimed };
}

export default { freeSignup, emailProblem, sourceHash, trapFilled, TRAP_FIELD, THROWAWAY_DOMAINS, LIMITS, WORDS, EMAIL_RE };

// lib/sparkIntake.js — hand one website inquiry to SPARK's intake.
//
// The flow step "Send the inquiry to SPARK" (lib/flowActions.js) posts the
// inquiry to LUMEN POST /api/v1/internal/intake/website, the same door
// iadm-webhooks' arion-event-processor uses (src/shared/spark-intake.js there):
// LUMEN's services/intake/inboxLead.createInboxLead, the one writer of every
// non-search lead. LUMEN asks the subscription again (its own wall) and is
// idempotent on external_ref (the website row's id), so a retry never makes a
// second lead.
//
// Settings, the names arion-api already uses for LUMEN
// (lib/contentAgent/socialHandoff.js): LUMEN_API_BASE_URL (or LUMEN_API_URL),
// LUMEN_INTERNAL_SERVICE_TOKEN (or LUMEN_INTERNAL_TOKEN, else
// PLATFORM_INTERNAL_TOKEN, which LUMEN also accepts).
//
// NEVER THROWS. Answers { ok: true, status, body } or
// { ok: false, error, message, retry }: a 503 from LUMEN (it could not read the
// subscription), any 5xx, a timeout or no answer is retry: true; another 4xx is
// retry: false; settings missing is retry: true (nothing was sent).
import { platformInternalToken } from './platformEnv.js';

export const INTAKE_PATH = '/api/v1/internal/intake/website';
export const INTAKE_TIMEOUT_MS = 8000;

export function lumenBase(env = process.env) {
  return String(env.LUMEN_API_BASE_URL || env.LUMEN_API_URL || env.SPARK_API_BASE_URL || '').trim().replace(/\/+$/, '');
}

export function lumenToken(env = process.env) {
  return String(env.LUMEN_INTERNAL_SERVICE_TOKEN || env.LUMEN_INTERNAL_TOKEN || '').trim() || platformInternalToken(env);
}

export async function postWebsiteLead(lead, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = INTAKE_TIMEOUT_MS } = {}) {
  const base = lumenBase(env);
  const token = lumenToken(env);
  if (!base || !token) {
    return { ok: false, error: 'not_configured', retry: true, message: 'The SPARK address or token is not set on ARION, so the inquiry was not sent. It will be tried again.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}${INTAKE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify(lead),
      signal: controller.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    if (res.ok) return { ok: true, status: res.status, body: body || {} };
    const retry = res.status >= 500 || res.status === 408 || res.status === 429;
    return {
      ok: false, status: res.status, error: body?.error || 'intake_refused', retry,
      message: retry
        ? `SPARK could not take the inquiry just now (${res.status}). It will be tried again.`
        : `SPARK refused the inquiry (${res.status}${body?.error ? `: ${body.error}` : ''}).`,
    };
  } catch (err) {
    const timedOut = err?.name === 'AbortError';
    return {
      ok: false, error: timedOut ? 'timeout' : 'unreachable', retry: true,
      message: timedOut ? `SPARK did not answer within ${Math.round(timeoutMs / 1000)} seconds. It will be tried again.` : 'SPARK could not be reached. It will be tried again.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export default { postWebsiteLead, lumenBase, lumenToken, INTAKE_PATH };

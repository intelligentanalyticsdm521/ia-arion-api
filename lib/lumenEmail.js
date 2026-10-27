// lib/lumenEmail.js — arion-api's door to LUMEN's ONE templated email sender.
//
//   POST {LUMEN_API_BASE_URL}/api/v1/internal/email/send-by-template-key
//   header: x-internal-token
//   body:   { tenantId, templateKey, recipientEmail, context, options }
//
// The same door lib/welcomeEmail.js and lib/siteRequests.js already use: email
// templates (lumen.email_template), senders, the campaign record and the send
// itself live in LUMEN. This file only carries the request; it decides
// nothing about whether a message may go (that is platform-api's gate, asked
// by the caller first) and it never throws.

const DEFAULT_TIMEOUT_MS = 8000;

export function lumenBase(env = process.env) {
  return String(env.LUMEN_API_BASE_URL || env.SPARK_API_BASE_URL || '').replace(/\/+$/, '');
}

export function lumenEmailToken(env = process.env) {
  return env.LUMEN_EMAIL_INTERNAL_TOKEN
    || env.LUMEN_INTERNAL_SERVICE_TOKEN
    || env.LUMEN_WALKTHROUGH_SEED_TOKEN
    || env.WALKTHROUGH_SEED_INTERNAL_TOKEN
    || '';
}

/**
 * Send one templated email through LUMEN.
 * @returns {Promise<{ ok: boolean, status?: number, error?: string, body?: object }>} never throws
 */
export async function sendTemplatedEmail({
  tenantId, templateKey, recipientEmail, context = {}, options = {},
  env = process.env, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const base = lumenBase(env);
  const token = lumenEmailToken(env);
  if (!base || !token) return { ok: false, error: 'not_configured' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/api/v1/internal/email/send-by-template-key`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-internal-token': token,
        'x-tenant-id': String(tenantId || ''),
      },
      body: JSON.stringify({ tenantId, templateKey, recipientEmail, context, options }),
      signal: ctrl.signal,
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 300) || `lumen_http_${res.status}` };
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'fetch_error') };
  } finally {
    clearTimeout(timer);
  }
}

export default { sendTemplatedEmail, lumenBase, lumenEmailToken };

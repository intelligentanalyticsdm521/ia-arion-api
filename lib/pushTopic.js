// lib/pushTopic.js - arion-api's door to the platform's ONE push sender, by topic
// (Runs itself, 9 Nov 2026: knowledge-base/run-briefs/RUNS_ITSELF_NOTIFICATIONS_BRIEF.md).
//
//   POST {PLATFORM_API_URL}/internal/push/topic   x-internal-token: PLATFORM_INTERNAL_TOKEN
//   body   { tenant_id, topic, title, body, url, tag }
//   answer 200 { sent, removed, failed, total, skipped_off }, 400 bad topic/GUID/url,
//          503 no VAPID keys (or the topic store is missing)
//
// platform-api decides WHO hears it: every portal user of the business with a
// device signed up and the topic on (posts, expenses and weekly_report are on
// until a person turns them off; google_reviews and other are off). This file
// never decides that and never holds a second push key.
//
// FAIL DIRECTION. Never throws, never reports a send it did not get: every
// answer is { ok, status, reason, ... } with a named reason, so the caller can
// log it and record it. A push that fails never fails the work that asked for
// it (a draft, a review taken in).
import { platformApiUrl, platformInternalToken } from './platformEnv.js';

export const TOPIC_ROUTE = '/internal/push/topic';
export const PUSH_TOPICS = Object.freeze(['posts', 'expenses', 'weekly_report', 'google_reviews', 'other']);
const TIMEOUT_MS = 5000;

/** A transient answer (worth trying again later): nothing reached, a timeout, a 5xx. PURE. */
export function isTransient(out) {
  if (!out || out.ok) return false;
  return out.status === 0 || out.status == null || out.status >= 500;
}

/**
 * Send one notification to every device of this business whose person has the topic on.
 * @param {{ tenantId, topic, title, body?, url?, tag? }} n  url is a Portal path ("/app/...")
 * @param {{ env?, fetchImpl?, timeoutMs? }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, reason: string|null, sent?, removed?, failed?, total?, skipped_off? }>}
 */
export async function pushTopic(n, opts = {}) {
  const env = opts.env || process.env;
  const base = platformApiUrl(env);
  const token = platformInternalToken(env);
  if (!base || !token) return { ok: false, status: 0, reason: 'push_not_configured' };
  if (!PUSH_TOPICS.includes(n?.topic)) return { ok: false, status: 0, reason: 'bad_topic' };
  const doFetch = opts.fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(`${base}${TOPIC_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({
        tenant_id: String(n.tenantId || ''),
        topic: n.topic,
        title: n.title,
        body: n.body ?? '',
        url: n.url || undefined,
        tag: n.tag || undefined,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs || TIMEOUT_MS),
    });
    let json = null;
    try { json = typeof res?.json === 'function' ? await res.json() : null; } catch { json = null; }
    const status = Number(res?.status) || 0;
    if (status < 200 || status >= 300) {
      const reason = status === 503 ? 'push_unavailable_on_platform' : status === 400 ? 'push_refused' : `push_http_${status}`;
      return { ok: false, status, reason, error: json?.error || null };
    }
    return {
      ok: true, status, reason: null,
      sent: Number(json?.sent) || 0,
      removed: Number(json?.removed) || 0,
      failed: Number(json?.failed) || 0,
      total: Number(json?.total) || 0,
      skipped_off: Number(json?.skipped_off) || 0,
    };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return { ok: false, status: 0, reason: timedOut ? 'push_timeout' : 'push_unreachable', error: err?.message || null };
  }
}

export default { pushTopic, isTransient, TOPIC_ROUTE, PUSH_TOPICS };

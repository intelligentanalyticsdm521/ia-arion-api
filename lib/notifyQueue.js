// lib/notifyQueue.js — the ONE place arion-api queues a message on the
// platform outbox (platform.notification_event, iadm_services).
//
// Same contract as oliver `lib/notify.js`, LUMEN `src/lib/notifyQueue.js` and
// iadm-webhooks `src/shared/notify-queue.js`: categoryKey REQUIRED, the rule
// key defaults to it, and an idempotency key the UNIQUE index
// UX_platform_notification_event_dedupe enforces (a permanent `once:` key for
// "send this warning step once", else a ten-second retry key).
//
// IT DOES NOT ASK THE PREFERENCE GATE, and that is not an omission: the DRAIN
// asks. iadm-webhooks' notification-processor is the one place every row
// passes on its way to a person, and it sends nothing a gate has not approved
// (platform-api POST /internal/notify/can-send). A row written here waits
// there, queued, until the gate says yes.

import crypto from 'node:crypto';
import sql from 'mssql';

/** Mirrors oliver lib/notify.js, LUMEN notifyQueue.js and platform-api lib/notificationGate.js. */
export const CANONICAL_CATEGORY_KEYS = Object.freeze([
  'transactional',
  'reminders',
  'updates',
  'reviews',
  'marketing',
  'owner_alerts',
]);

const UNIQUE_VIOLATION = new Set([2601, 2627]);
const DEDUPE_INDEX = 'UX_platform_notification_event_dedupe';
const DEDUPE_BUCKET_MS = 10_000;

/** The ten-second retry key (same shape in every repo). */
export function defaultDedupeKey(o, now = Date.now()) {
  const fp = crypto.createHash('sha256').update([
    String(o.channel || ''),
    String(o.to || '').toLowerCase(),
    String(o.categoryKey || ''),
    String(o.ruleKey || ''),
    String(o.sourceEntityId || ''),
    String(o.subject || ''),
    String(o.bodyHtml || o.bodyText || ''),
  ].join('')).digest('hex').slice(0, 40);
  return `w:${fp}:${Math.floor(now / DEDUPE_BUCKET_MS)}`;
}

/**
 * Queue one email.
 * @returns {Promise<{notificationId: string|null, status: 'queued'|'duplicate'}>}
 * @throws when a required argument is missing (a programming error).
 */
export async function queueNotification({
  pool, tenantId, to, categoryKey, ruleKey = null,
  subject = null, bodyHtml = null, bodyText = null,
  sourceProduct = 'arion', sourceEntityType = null, sourceEntityId = null,
  dedupeKey = null, now = Date.now(),
}) {
  if (!pool) throw new Error('notifyQueue: pool is required');
  if (!tenantId) throw new Error('notifyQueue: tenantId is required');
  if (!to) throw new Error('notifyQueue: to is required');
  if (!categoryKey || !CANONICAL_CATEGORY_KEYS.includes(categoryKey)) {
    throw new Error(`notifyQueue: categoryKey must be one of ${CANONICAL_CATEGORY_KEYS.join(', ')}`);
  }
  const rk = ruleKey || categoryKey;
  const key = dedupeKey || defaultDedupeKey({ channel: 'email', to, categoryKey, ruleKey: rk, sourceEntityId, subject, bodyHtml, bodyText }, now);
  const id = crypto.randomUUID();
  try {
    await pool.request()
      .input('id', sql.UniqueIdentifier, id)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('channel', sql.NVarChar(10), 'email')
      .input('to', sql.NVarChar(254), to)
      .input('subject', sql.NVarChar(500), subject)
      .input('bodyHtml', sql.NVarChar(sql.MAX), bodyHtml)
      .input('bodyText', sql.NVarChar(sql.MAX), bodyText)
      .input('ruleKey', sql.NVarChar(80), rk)
      .input('categoryKey', sql.NVarChar(40), categoryKey)
      .input('dedupeKey', sql.NVarChar(200), key)
      .input('sourceProduct', sql.NVarChar(20), sourceProduct)
      .input('entityType', sql.NVarChar(50), sourceEntityType)
      .input('entityId', sql.UniqueIdentifier, sourceEntityId)
      .query(`
        INSERT INTO platform.notification_event
          (notification_id, tenant_id, channel, to_address, subject,
           body_html, body_text, rule_key, category_key, dedupe_key,
           source_product, source_entity_type, source_entity_id, status, created_at)
        VALUES
          (@id, @tenantId, @channel, @to, @subject,
           @bodyHtml, @bodyText, @ruleKey, @categoryKey, @dedupeKey,
           @sourceProduct, @entityType, @entityId, 'queued', SYSDATETIMEOFFSET())`);
  } catch (e) {
    // Matched on the NAMED index: a unique violation from another index is a real error.
    if (UNIQUE_VIOLATION.has(e?.number) && String(e?.message || '').includes(DEDUPE_INDEX)) {
      return { notificationId: null, status: 'duplicate' };
    }
    throw e;
  }
  return { notificationId: id, status: 'queued' };
}

export default { queueNotification, defaultDedupeKey, CANONICAL_CATEGORY_KEYS };

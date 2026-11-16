// lib/contentAgent/finishedEmail.js — "ARION finished your content: 10 items
// to review" (Brandon, 27 Oct 2026: "we should be sending an email when the
// agents finish ... it shouldn't trigger until the agent is fully finished
// with its task ... it's considered a system transactional sent from" the
// platform owner).
//
// ONE EMAIL PER BUSINESS PER FINISHED BATCH, and only when something new waits:
//   · the month plan's "Write these drafts" queue, once the business's LAST
//     queued row is done (lib/contentPlan/writer.js enqueue);
//   · a weekly / flow run, once every role of that business has run
//     (lib/contentAgent/tick.js, the end of the business's turn).
// A batch where nothing new waits in Needs you sends nothing.
//
// THREE SEAMS, NONE OF THEM REIMPLEMENTED HERE
//   the gate      platform-api POST /internal/notify/can-send (lib/notificationGate.js),
//                 asked for the business with the owner's address and the
//                 owner_alerts category (the one canonical key for a message
//                 addressed to the business owner). Cannot decide = HELD, not sent.
//   the sender    LUMEN's templated email door (lib/lumenEmail.js), template
//                 'arion.content_finished' (LUMEN migration 227, a system
//                 transactional template), sent from the platform owner,
//                 Intelligent Analytics' sender (lib/agency.js houseAgencyTenantId;
//                 IDA, the platform owner, has no sender of its own yet). A
//                 system send makes NO campaign row (LUMEN sendByTemplateKey,
//                 D-CAMPAIGNS-SYSTEM-ROWS): it never shows in SPARK's Campaigns.
//   the name      platform-api's one business identity (lib/businessIdentityClient.js).
//
// ONCE. arion.content_finished_notice (migration 106) holds one row per batch,
// keyed on the business and the exact set of new items; the INSERT is the
// claim, a second claim of the same batch sends nothing, and a send that fails
// gives the claim back. A claim that cannot be written (the table is missing)
// sends nothing: an email twice is worse than an email missing.
//
// Never throws: the drafts are already saved and must stand whatever email does.

import crypto from 'node:crypto';
import sql from 'mssql';
import { canSend as defaultCanSend, GateUnavailable } from '../notificationGate.js';
import { businessDisplayName } from '../businessIdentityClient.js';
import { sendTemplatedEmail, lumenBase, lumenEmailToken } from '../lumenEmail.js';
import { houseAgencyTenantId } from '../agency.js';
import { getSharedProfile } from '../../db/platformPool.js';
import { BRAND, businessBrandKey, portalUrlFor } from "../brand.js";
import { getPlatformPool } from '../../db/platformPool.js';

export const FINISHED_TEMPLATE_KEY = 'arion.content_finished';
export const FINISHED_CATEGORY = 'owner_alerts';

export const FINISHED_OUTCOME = Object.freeze({
  SENT: 'sent',
  NOTHING_WAITING: 'nothing_waiting',
  NO_RECIPIENT: 'no_owner_email',
  HELD: 'held_gate_unavailable',
  SUPPRESSED: 'suppressed_by_preference',
  DUPLICATE: 'already_sent',
  CLAIM_UNAVAILABLE: 'claim_unavailable',
  SEND_FAILED: 'send_failed',
  NOT_CONFIGURED: 'email_door_not_configured',
});

const UNIQUE_VIOLATION = new Set([2601, 2627]);

export function portalBase(env = process.env) {
  return (env.PORTAL_BASE_URL || env.PUBLIC_PORTAL_URL
    || BRAND.portalUrl).replace(/\/+$/, '');
}

/** Agents & Automations > ARION > Needs you (Portal src/pages/argus/ArgusAgentPage.tsx). */
// brandKey: the business's brand (core.tenants.signup_brand); IA's link is unchanged.
export function needsYouUrl(env = process.env, brandKey = 'ia') {
  return `${portalUrlFor(brandKey, portalBase(env), env)}/app/services/argus_agent_arion?tab=needs-you`;
}

/** One key per batch: the business and the exact set of new items. PURE. */
export function batchKey(tenantId, refs = []) {
  const ids = [...new Set(refs.map((r) => String(r).toLowerCase()))].sort();
  const fp = crypto.createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 40);
  return `arion_finished:${String(tenantId).toLowerCase()}:${fp}`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const TYPE_WORDS = Object.freeze({
  blog_post: ['blog post', 'blog posts'],
  social_post: ['social post', 'social posts'],
  social_carousel: ['social post', 'social posts'],
  social_reel: ['reel', 'reels'],
});

function joinList(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * The words of the email from the batch's new drafts and planned pieces that
 * wait for the owner's answers. PURE.
 * @param {Array<{content_type, review_status}>} rows the batch's new drafts
 * @param {number} questions planned pieces waiting for the owner's answers
 */
export function finishedWords(rows = [], questions = 0) {
  const counts = new Map();
  let waiting = 0;
  let wentOut = 0;
  for (const r of rows) {
    const [one, many] = TYPE_WORDS[r.content_type] || ['piece', 'pieces'];
    const c = counts.get(one) || { n: 0, one, many };
    c.n += 1;
    counts.set(one, c);
    if (r.review_status === 'pending' || r.review_status === 'escalated') waiting += 1;
    else wentOut += 1;
  }
  const q = Math.max(0, Number(questions) || 0);
  const parts = [...counts.values()].map((c) => plural(c.n, c.one, c.many));
  if (q) parts.push(plural(q, 'planned piece that needs your answers first', 'planned pieces that need your answers first'));
  const total = waiting + q;
  return {
    total,
    items_words: plural(total, 'item', 'items'),
    written: joinList(parts),
    automatic_line: wentOut
      ? `${plural(wentOut, 'piece', 'pieces')} already went out by ${wentOut === 1 ? 'itself' : 'themselves'}, from the roles you set to Automatic.`
      : '',
  };
}

/** The batch's new drafts, with where each one stands now. */
export async function readBatch(pool, tenantId, outputIds = []) {
  const ids = [...new Set(outputIds.map(String).filter(Boolean))];
  if (!ids.length) return [];
  const req = pool.request().input('t', sql.UniqueIdentifier, tenantId);
  const names = ids.map((id, i) => { req.input(`o${i}`, sql.UniqueIdentifier, id); return `@o${i}`; });
  const r = await req.query(`SELECT output_id, content_type, review_status FROM arion.content_agent_output
                              WHERE tenant_id = @t AND output_id IN (${names.join(', ')})`);
  return r.recordset || [];
}

/** The owner's address (core.tenants.primary_contact_email). */
export async function ownerEmailOf(tenantId) {
  const p = await getSharedProfile(tenantId);
  return String(p?.primary_contact_email || '').trim().toLowerCase() || null;
}

async function claim(pool, { key, tenantId, source, waiting }) {
  try {
    await pool.request()
      .input('k', sql.NVarChar(120), key)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('s', sql.NVarChar(20), source)
      .input('n', sql.Int, waiting)
      .query(`INSERT INTO arion.content_finished_notice (notice_key, tenant_id, source, items_waiting)
              VALUES (@k, @t, @s, @n)`);
    return 'claimed';
  } catch (err) {
    if (UNIQUE_VIOLATION.has(err?.number)) return 'duplicate';
    console.warn(`[content-finished] claim for ${tenantId} could not be written: ${err?.message}`);
    return 'unavailable';
  }
}

async function release(pool, key) {
  try {
    await pool.request().input('k', sql.NVarChar(120), key)
      .query('DELETE FROM arion.content_finished_notice WHERE notice_key = @k');
  } catch { /* best effort: the log line is the record */ }
}

/**
 * Tell the owner a finished batch waits for them.
 *
 * @param {object}   a.pool
 * @param {string}   a.tenantId      the business
 * @param {string[]} [a.outputIds]   the batch's new drafts
 * @param {string[]} [a.questionItemIds] planned pieces now waiting for the owner's answers
 * @param {'plan'|'run'} [a.source]
 * @returns {Promise<{ outcome, total?, to?, reason? }>} never throws
 */
export async function notifyContentFinished({
  pool, tenantId, outputIds = [], questionItemIds = [], source = 'run',
  log = () => {}, env = process.env, deps = {},
}) {
  const gate = deps.canSend || defaultCanSend;
  const send = deps.send || sendTemplatedEmail;
  const ownerOf = deps.ownerEmail || ownerEmailOf;
  const nameOf = deps.businessName || businessDisplayName;
  const read = deps.readBatch || readBatch;
  const brandOf = deps.brandKey || ((tid) => businessBrandKey(() => getPlatformPool(), tid));
  // No door to LUMEN on this host (a dev box, the tests): nothing is read or claimed.
  if (!deps.send && (!lumenBase(env) || !lumenEmailToken(env))) {
    log(`content finished for ${tenantId}: the email door is not configured here, nothing sent`);
    return { outcome: FINISHED_OUTCOME.NOT_CONFIGURED };
  }
  try {
    const rows = await read(pool, tenantId, outputIds);
    const words = finishedWords(rows, questionItemIds.length);
    if (words.total < 1) return { outcome: FINISHED_OUTCOME.NOTHING_WAITING, total: 0 };

    const to = await ownerOf(tenantId);
    if (!to) {
      log(`content finished for ${tenantId}: no owner email, nothing sent`);
      return { outcome: FINISHED_OUTCOME.NO_RECIPIENT, total: words.total };
    }

    let verdict;
    try {
      verdict = await gate({ tenantId, channel: 'email', to, categoryKey: FINISHED_CATEGORY });
    } catch (err) {
      if (!(err instanceof GateUnavailable)) throw err;
      log(`content finished for ${tenantId} HELD: the preference gate could not decide (${err.reason})`);
      return { outcome: FINISHED_OUTCOME.HELD, reason: err.reason, total: words.total };
    }
    if (!verdict?.allowed) {
      log(`content finished for ${tenantId} suppressed by preference (${verdict?.reason || 'no reason given'})`);
      return { outcome: FINISHED_OUTCOME.SUPPRESSED, reason: verdict?.reason || null, total: words.total };
    }

    const key = batchKey(tenantId, [...outputIds, ...questionItemIds.map((id) => `q:${id}`)]);
    const claimed = await claim(pool, { key, tenantId, source, waiting: words.total });
    if (claimed === 'duplicate') return { outcome: FINISHED_OUTCOME.DUPLICATE, total: words.total };
    if (claimed !== 'claimed') return { outcome: FINISHED_OUTCOME.CLAIM_UNAVAILABLE, total: words.total };

    const businessName = await nameOf(tenantId);
    const brandKey = await brandOf(tenantId);
    const res = await send({
      // Sent as Intelligent Analytics (its sender, its record) until IDA has one.
      tenantId: houseAgencyTenantId(env),
      templateKey: FINISHED_TEMPLATE_KEY,
      recipientEmail: to,
      context: {
        business_name: businessName,
        tenant: { name: businessName },
        arion: { ...words, total: String(words.total), needs_you_url: needsYouUrl(env, brandKey) },
      },
      options: { escapeHtmlValues: true, correlationId: key },
      env,
    });
    if (!res?.ok) {
      await release(pool, key);
      log(`content finished for ${tenantId} not sent: ${res?.error || 'send failed'}`);
      return { outcome: FINISHED_OUTCOME.SEND_FAILED, reason: res?.error || null, total: words.total };
    }
    log(`content finished for ${tenantId}: emailed ${to} (${words.items_words} to review)`);
    return { outcome: FINISHED_OUTCOME.SENT, to, total: words.total };
  } catch (err) {
    console.warn(`[content-finished] ${tenantId}: rule=finished_email_failed detail=${err?.message}`);
    return { outcome: FINISHED_OUTCOME.SEND_FAILED, reason: err?.message || null };
  }
}

export default {
  FINISHED_TEMPLATE_KEY, FINISHED_CATEGORY, FINISHED_OUTCOME, needsYouUrl, batchKey,
  finishedWords, readBatch, notifyContentFinished,
};

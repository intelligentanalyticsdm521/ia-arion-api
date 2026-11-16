// lib/contentAgent/postsPush.js - "2 posts are ready for your OK" on the owner's phone
// (Runs itself, approved 9 Nov 2026: knowledge-base/walks/MOCKUP_RUNS_ITSELF_NOTIFICATIONS_2026-11-09.html,
// first phone; run-briefs/RUNS_ITSELF_NOTIFICATIONS_BRIEF.md, Builder B item 1).
//
// Until this file a post held for the owner's OK told no one but an email. Now,
// whenever an agent leaves posts waiting in Needs you, the business gets ONE
// push on the topic "posts" (platform-api POST /internal/push/topic, through
// lib/pushTopic.js), grouped per business:
//
//   title  "1 post is ready for your OK" | "N posts are ready for your OK"
//   body   "A blog post and a LinkedIn post, written with you in mind. Tap to read and approve."
//   url    the one place those posts wait: the role's Needs you (ARGUS > Agents >
//          ARION - Blog / ARION - Social, /app/services/argus_agent_arion?role=...), or,
//          when blog and social posts both wait, ARGUS > Workflows > Needs you
//          filtered to ARION (/app/services/argus_workflows?tab=needs-you&from=arion),
//          the one list that shows both
//   tag    posts-<business>: a newer one replaces the older on the phone
//
// N counts EVERY post of the business still waiting (the same drafts Needs you
// lists: openDraft.js WAITING_WHERE, blog and social only), not just the new ones.
//
// WHEN. Called where posts come to wait for the owner: a role run that left
// drafts (lib/roles/runRole.js, after the background draft), the month plan's
// "Write these drafts" batch (lib/contentPlan/writer.js) and a weekly run
// (lib/contentAgent/tick.js), next to the "finished" email. Never for Ask ARGUS
// (the owner is in the chat, reading the draft that moment).
//
// ONCE. Each waiting post is claimed once, forever, in arion.content_finished_notice
// (migration 106, the finished email's claim table; key "posts_push:<draft>"). A
// call pushes only when at least one waiting post was never pushed before, so the
// same hold, or the same draft reached by two doors, never pushes twice. A push
// that does not go out for a passing reason (platform-api unreachable, a 5xx)
// gives its claims back so the next call tries again; a refusal keeps them.
// A claim that cannot be written sends nothing: a push twice is worse than one late.
//
// Never throws: the drafts are saved and stand whatever the phone hears.
import sql from 'mssql';
import { WAITING_WHERE } from './openDraft.js';
import { roleForType } from '../contentPlan/layers.js';
import { pushTopic as defaultPushTopic, isTransient } from '../pushTopic.js';
import { platformApiUrl, platformInternalToken } from '../platformEnv.js';

export const POSTS_TOPIC = 'posts';
export const POST_TYPES = Object.freeze(['blog_post', 'social_post', 'social_carousel', 'social_reel']);
export const CLAIM_PREFIX = 'posts_push:';

export const POSTS_OUTCOME = Object.freeze({
  PUSHED: 'pushed',
  NOTHING_WAITING: 'nothing_waiting',
  ALREADY_PUSHED: 'already_pushed',
  NOT_CONFIGURED: 'push_not_configured',
  CLAIM_UNAVAILABLE: 'claim_unavailable',
  PUSH_FAILED: 'push_failed',
  ERROR: 'error',
});

const CHANNEL_NAMES = Object.freeze({ facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X' });
const UNIQUE_VIOLATION = new Set([2601, 2627]);

/** "1 post is ready for your OK" / "N posts are ready for your OK". PURE. */
export function postsTitle(n) {
  return n === 1 ? '1 post is ready for your OK' : `${n} posts are ready for your OK`;
}

function channelsOf(json) {
  try {
    const v = typeof json === 'string' ? JSON.parse(json || '[]') : json;
    return Array.isArray(v) ? [...new Set(v.map((c) => String(c).trim().toLowerCase()).filter(Boolean))] : [];
  } catch { return []; }
}

/** What one waiting draft is, in words: ["blog post", "blog posts"]. PURE. */
export function kindOf(row) {
  if (row?.content_type === 'blog_post') return ['blog post', 'blog posts'];
  const ch = channelsOf(row?.channels_json);
  const name = ch.length === 1 ? CHANNEL_NAMES[ch[0]] : null;
  return name ? [`${name} post`, `${name} posts`] : ['social post', 'social posts'];
}

const article = (word) => (/^[aeiou]/i.test(word) || /^X\b/.test(word) ? 'an' : 'a');

function joinList(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "A blog post and a LinkedIn post, written with you in mind. Tap to read and approve." PURE. */
export function postsBody(rows = []) {
  const kinds = new Map();
  for (const r of rows) {
    const [one, many] = kindOf(r);
    const k = kinds.get(one) || { n: 0, one, many };
    k.n += 1;
    kinds.set(one, k);
  }
  // Blog posts first, then each social kind in the order it waits.
  const list = [...kinds.values()].sort((a, b) => (a.one === 'blog post' ? -1 : b.one === 'blog post' ? 1 : 0));
  const said = joinList(list.map((k) => (k.n === 1 ? `${article(k.one)} ${k.one}` : `${k.n} ${k.many}`)));
  const lead = said ? said.charAt(0).toUpperCase() + said.slice(1) : 'Your posts';
  return `${lead}, written with you in mind. Tap to read and approve.`;
}

/** The role a waiting draft belongs to (arion.blog | arion.social). PURE. */
export function roleOf(row) {
  const key = String(row?.job_key || '').trim().toLowerCase();
  if (key === 'arion.blog' || key === 'arion.social') return key;
  return roleForType(row?.content_type);
}

/** Where a tap opens: the role's Needs you, or Workflows > Needs you from ARION when both roles wait. PURE. */
export function postsUrl(rows = []) {
  const roles = [...new Set(rows.map(roleOf))];
  if (roles.length === 1) return `/app/services/argus_agent_arion?role=${encodeURIComponent(roles[0])}`;
  return '/app/services/argus_workflows?tab=needs-you&from=arion';
}

/** The notification for these waiting posts. PURE. */
export function postsNotice(tenantId, rows) {
  return {
    tenantId,
    topic: POSTS_TOPIC,
    title: postsTitle(rows.length),
    body: postsBody(rows),
    url: postsUrl(rows),
    tag: `posts-${String(tenantId).toLowerCase()}`,
  };
}

/** Every post of this business still waiting for the owner (blog and social; not review replies). */
export async function readWaitingPosts(pool, tenantId) {
  const read = (withPlan) => {
    const req = pool.request().input('t', sql.UniqueIdentifier, tenantId);
    const types = POST_TYPES.map((t, i) => { req.input(`ty${i}`, sql.NVarChar(40), t); return `@ty${i}`; });
    return req.query(`SELECT o.output_id, o.content_type, o.job_key, ${withPlan ? 'p.channels_json' : 'NULL AS channels_json'}
                        FROM arion.content_agent_output o
                        ${withPlan ? 'LEFT JOIN arion.content_plan_item p ON p.tenant_id = o.tenant_id AND p.item_id = o.plan_item_id' : ''}
                       WHERE ${WAITING_WHERE} AND o.content_type IN (${types.join(', ')})`);
  };
  let r;
  try {
    r = await read(true);
  } catch (err) {
    // A database without the month plan (migration 100) still has the drafts: they are
    // counted without their channel ("a social post"), never left untold.
    if (!/content_plan_item/i.test(String(err?.message || ''))) throw err;
    r = await read(false);
  }
  return r.recordset || [];
}

/** The drafts of this business already pushed (lower-case ids), so a call does not re-claim each one. */
export async function readPushed(pool, tenantId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('p', sql.NVarChar(40), `${CLAIM_PREFIX}%`)
    .query('SELECT notice_key FROM arion.content_finished_notice WHERE tenant_id = @t AND notice_key LIKE @p');
  return new Set((r.recordset || []).map((x) => String(x.notice_key).slice(CLAIM_PREFIX.length).toLowerCase()));
}

/** Claim one waiting post: 'claimed' | 'duplicate' | 'unavailable'. */
export async function claimPost(pool, { tenantId, outputId, source, waiting }) {
  try {
    await pool.request()
      .input('k', sql.NVarChar(120), `${CLAIM_PREFIX}${String(outputId).toLowerCase()}`)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('s', sql.NVarChar(20), source === 'plan' ? 'plan' : 'run')
      .input('n', sql.Int, waiting)
      .query(`INSERT INTO arion.content_finished_notice (notice_key, tenant_id, source, items_waiting)
              VALUES (@k, @t, @s, @n)`);
    return 'claimed';
  } catch (err) {
    if (UNIQUE_VIOLATION.has(err?.number)) return 'duplicate';
    console.warn(`[posts-push] claim for ${tenantId} could not be written: ${err?.message}`);
    return 'unavailable';
  }
}

async function releasePosts(pool, outputIds) {
  for (const id of outputIds) {
    try {
      await pool.request().input('k', sql.NVarChar(120), `${CLAIM_PREFIX}${String(id).toLowerCase()}`)
        .query('DELETE FROM arion.content_finished_notice WHERE notice_key = @k');
    } catch (err) {
      console.warn(`[posts-push] claim for ${id} not given back: ${err?.message}`);
    }
  }
}

/**
 * Tell the owner's phone that posts wait for their OK (see the head).
 * @param {{ pool, tenantId, source?: 'run'|'plan', env?, fetchImpl?, deps? }} a
 *   deps: { pushTopic, readWaiting } test seams
 * @returns {Promise<{ outcome, waiting?, fresh?, reason?, sent?, total?, skipped_off? }>} never throws
 */
export async function notifyPostsWaiting({ pool, tenantId, source = 'run', env = process.env, fetchImpl, deps = {} }) {
  const push = deps.pushTopic || defaultPushTopic;
  const read = deps.readWaiting || readWaitingPosts;
  // No door to platform-api on this host (a dev box, the tests): nothing is read or claimed.
  if (!deps.pushTopic && (!platformApiUrl(env) || !platformInternalToken(env))) {
    return { outcome: POSTS_OUTCOME.NOT_CONFIGURED };
  }
  try {
    const rows = await read(pool, tenantId);
    if (!rows.length) return { outcome: POSTS_OUTCOME.NOTHING_WAITING, waiting: 0 };

    let pushed;
    try {
      pushed = await (deps.readPushed || readPushed)(pool, tenantId);
    } catch (err) {
      console.warn(`[posts-push] ${tenantId}: the claims could not be read (${err?.message}); nothing pushed`);
      return { outcome: POSTS_OUTCOME.CLAIM_UNAVAILABLE, waiting: rows.length };
    }
    const fresh = [];
    for (const row of rows) {
      if (pushed.has(String(row.output_id).toLowerCase())) continue;
      const c = await claimPost(pool, { tenantId, outputId: row.output_id, source, waiting: rows.length });
      if (c === 'unavailable') {
        await releasePosts(pool, fresh);
        return { outcome: POSTS_OUTCOME.CLAIM_UNAVAILABLE, waiting: rows.length };
      }
      if (c === 'claimed') fresh.push(row.output_id);
    }
    if (!fresh.length) return { outcome: POSTS_OUTCOME.ALREADY_PUSHED, waiting: rows.length, fresh: 0 };

    const out = await push(postsNotice(tenantId, rows), { env, fetchImpl });
    if (!out?.ok) {
      if (isTransient(out)) await releasePosts(pool, fresh);
      console.warn(`[posts-push] ${tenantId}: ${rows.length} waiting, not pushed (${out?.reason || 'unknown'})`);
      return { outcome: POSTS_OUTCOME.PUSH_FAILED, reason: out?.reason || 'unknown', waiting: rows.length, fresh: fresh.length };
    }
    console.log(`[posts-push] ${tenantId}: "${postsTitle(rows.length)}" sent to ${out.sent} of ${out.total} device(s), ${out.skipped_off} with posts off`);
    return {
      outcome: POSTS_OUTCOME.PUSHED, waiting: rows.length, fresh: fresh.length,
      sent: out.sent, total: out.total, skipped_off: out.skipped_off,
    };
  } catch (err) {
    console.warn(`[posts-push] ${tenantId}: rule=posts_push_failed detail=${err?.message}`);
    return { outcome: POSTS_OUTCOME.ERROR, reason: err?.message || null };
  }
}

export default {
  POSTS_TOPIC, POST_TYPES, POSTS_OUTCOME, postsTitle, postsBody, postsUrl, postsNotice, kindOf, roleOf,
  readWaitingPosts, claimPost, notifyPostsWaiting,
};

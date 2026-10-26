// lib/contentPlan/learningReview.js — the weekly learning review, per role
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2 and section 2, layer 5).
//
// Reads the role's published posts and their results:
//   social  Social Studio's own numbers per post (lumen.social_post_metric
//           through core.tenant_social_post_target): likes + comments +
//           shares + clicks + saves, the post's engagements
//   blog    Search Console clicks to the post's address (arion.gsc_data), in
//           the 28 days after it went out, when Search Console is connected
// groups them by weekday, time slot, the post's type (the plan's label, else
// its content type) and cadence week (how many posts that week), and when one
// group clearly does better than another WITH ENOUGH POSTS (at least
// MIN_PER_GROUP in each) it writes a LEARNINGS PROPOSAL with the evidence
// through platform-api's internal proposal route. The owner approves it.
//
// Too little data says so and changes nothing: no proposal is written. No
// business's numbers are in this file; the thresholds are the generic rule
// for "clear" and nothing else.

import sql from 'mssql';
import { localParts } from '../businessTimeZone.js';
import { proposeKnowledge as defaultPropose, knowledgeFor as defaultKnowledgeFor } from '../team/knowledge.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { timeZoneFor } from './layers.js';
import { planSchemaReady } from './store.js';

export const MIN_PER_GROUP = 4;
/** "Clear": the better group's average is at least this many times the weaker one's ... */
export const CLEAR_RATIO = 1.5;
/** ... and at least this much higher in absolute terms (so 0.2 against 0.1 is not a finding). */
export const CLEAR_MIN_GAP = 1;
export const REVIEW_DAYS = 120;

const DAY_WORDS = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
const DIM_WORDS = {
  weekday: (k) => `posts on ${DAY_WORDS[k] || k}`,
  slot: (k) => `posts in the ${k}`,
  label: (k) => `"${k}" posts`,
  cadence: (k) => `posts in weeks with ${k}`,
};

/** morning (before noon), afternoon (noon to 5 PM), evening. PURE. */
export function slotOf(hour) {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/** ISO-like week key on the business's clock (Monday start). PURE. */
export function weekKey(at, tz) {
  const { date } = localParts(at, tz);
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

const round = (n) => Math.round(n * 10) / 10;

/**
 * The clear differences in a set of posts. PURE.
 * @param {Array<{ at: string, label?: string, value: number }>} posts
 * @returns {Array<{ dim, best: {key,n,mean}, worst: {key,n,mean}, groups: Array<{key,n,mean}> }>}
 */
export function findGroups(posts, { timeZone = 'America/Chicago', minPerGroup = MIN_PER_GROUP } = {}) {
  const usable = (Array.isArray(posts) ? posts : []).filter((p) => p && p.at && Number.isFinite(Number(p.value)));
  const perWeek = new Map();
  for (const p of usable) {
    const w = weekKey(p.at, timeZone);
    perWeek.set(w, (perWeek.get(w) || 0) + 1);
  }
  const keyOf = {
    weekday: (p) => localParts(p.at, timeZone).weekday,
    slot: (p) => slotOf(localParts(p.at, timeZone).hour),
    label: (p) => (p.label ? String(p.label) : null),
    cadence: (p) => { const n = perWeek.get(weekKey(p.at, timeZone)) || 1; return n >= 3 ? '3 or more posts' : `${n} post${n === 1 ? '' : 's'}`; },
  };
  const findings = [];
  for (const [dim, fn] of Object.entries(keyOf)) {
    const groups = new Map();
    for (const p of usable) {
      const k = fn(p);
      if (!k) continue;
      const g = groups.get(k) || { key: k, n: 0, sum: 0 };
      g.n += 1; g.sum += Number(p.value);
      groups.set(k, g);
    }
    const big = [...groups.values()].filter((g) => g.n >= minPerGroup).map((g) => ({ key: g.key, n: g.n, mean: g.sum / g.n }));
    if (big.length < 2) continue;
    big.sort((a, b) => b.mean - a.mean);
    const best = big[0];
    const worst = big[big.length - 1];
    const clear = best.mean - worst.mean >= CLEAR_MIN_GAP && best.mean >= worst.mean * CLEAR_RATIO;
    if (!clear) continue;
    findings.push({
      dim,
      best: { ...best, mean: round(best.mean) },
      worst: { ...worst, mean: round(worst.mean) },
      groups: big.map((g) => ({ ...g, mean: round(g.mean) })),
    });
  }
  return findings;
}

/** The learnings proposal's text: what the owner had, plus this review's findings. PURE. */
export function learningsBody({ existing, findings, metricWords, from, to, sample }) {
  const lines = [
    `## What the results show (review of ${to.slice(0, 10)})`,
    `From ${sample} published posts between ${from.slice(0, 10)} and ${to.slice(0, 10)}, measured by ${metricWords}:`,
    '',
    ...findings.map((f) => `- ${cap(DIM_WORDS[f.dim](f.best.key))} averaged ${f.best.mean} (${f.best.n} posts); ${DIM_WORDS[f.dim](f.worst.key)} averaged ${f.worst.mean} (${f.worst.n} posts).`),
  ];
  const prior = typeof existing === 'string' && existing.trim() ? `${existing.trim()}\n\n` : '';
  return `${prior}${lines.join('\n')}\n`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** This role's published posts with their results (never throws: unreadable = none, logged). */
export async function readResults(pool, tenantId, roleKey, { days = REVIEW_DAYS } = {}) {
  const planned = await planSchemaReady(pool);
  const label = planned ? 'COALESCE(i.label, o.content_type)' : 'o.content_type';
  const join = planned ? 'LEFT JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id' : '';
  try {
    if (roleKey === 'arion.blog') {
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, tenantId)
        .input('days', sql.Int, days)
        .query(`SELECT o.output_id, o.published_at AS at, ${label} AS label, g.clicks AS value
                  FROM arion.content_agent_output o ${join}
                  OUTER APPLY (SELECT COALESCE(SUM(d.clicks), 0) AS clicks
                                 FROM arion.gsc_data d
                                WHERE d.tenant_id = o.tenant_id AND o.url_slug IS NOT NULL AND LEN(o.url_slug) > 2
                                  AND d.page LIKE CONCAT('%/', o.url_slug, '%')
                                  AND d.report_date >= CAST(o.published_at AS date)
                                  AND d.report_date < DATEADD(DAY, 28, CAST(o.published_at AS date))) g
                 WHERE o.tenant_id = @t AND o.content_type = 'blog_post' AND o.published_at IS NOT NULL
                   AND o.published_at >= DATEADD(DAY, -@days, SYSDATETIMEOFFSET())
                   AND o.published_at <= DATEADD(DAY, -7, SYSDATETIMEOFFSET())`);
      return { ok: true, metricWords: 'Google search clicks in the 28 days after each post went out', posts: r.recordset || [] };
    }
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('ts', sql.NVarChar(100), String(tenantId))
      .input('days', sql.Int, days)
      .query(`SELECT o.output_id, p.published_at AS at, ${label} AS label,
                     COALESCE(m.engagements, 0) AS value
                FROM arion.content_agent_output o ${join}
                JOIN core.tenant_social_post p ON p.post_id = TRY_CAST(o.scheduled_social_post_id AS UNIQUEIDENTIFIER)
                OUTER APPLY (SELECT SUM(ISNULL(x.likes,0) + ISNULL(x.comments,0) + ISNULL(x.shares,0) + ISNULL(x.clicks,0) + ISNULL(x.saves,0)) AS engagements
                               FROM core.tenant_social_post_target t
                               JOIN lumen.social_post_metric x ON x.target_id = t.target_id AND x.tenant_id = @ts
                              WHERE t.post_id = p.post_id) m
               WHERE o.tenant_id = @t AND o.content_type IN ('social_post','social_carousel')
                 AND o.scheduled_social_post_id IS NOT NULL AND o.scheduled_social_post_id NOT LIKE 'claim:%'
                 AND p.published_at IS NOT NULL
                 AND p.published_at >= DATEADD(DAY, -@days, SYSDATETIMEOFFSET())
                 AND p.published_at <= DATEADD(DAY, -2, SYSDATETIMEOFFSET())`);
    return { ok: true, metricWords: 'likes, comments, shares, clicks and saves on each post', posts: r.recordset || [] };
  } catch (err) {
    console.warn(`[learning-review] ${tenantId} ${roleKey}: results unreadable: ${err.message}`);
    return { ok: false, posts: [] };
  }
}

/**
 * Review one role for one business.
 * @returns {Promise<{ tenantId, roleKey, outcome: 'proposed'|'not_enough'|'no_clear_difference'|'unreadable'|'not_stored', findings? }>}
 */
export async function reviewRole({ pool, tenantId, roleKey, now = new Date(), deps = {} }) {
  const results = await (deps.readResults || readResults)(pool, tenantId, roleKey);
  if (!results.ok) return { tenantId, roleKey, outcome: 'unreadable' };
  const posts = results.posts.map((p) => ({ at: new Date(p.at).toISOString(), label: p.label, value: Number(p.value) || 0 }));
  if (posts.length < MIN_PER_GROUP * 2) return { tenantId, roleKey, outcome: 'not_enough', sample: posts.length };

  const brief = await (deps.briefFor || seamBriefFor)(tenantId).then((r) => (r?.ok ? r.brief : null)).catch(() => null);
  const tz = await (deps.timeZoneFor || timeZoneFor)(pool, tenantId, brief);
  const findings = findGroups(posts, { timeZone: tz });
  if (!findings.length) return { tenantId, roleKey, outcome: 'no_clear_difference', sample: posts.length };

  const known = await (deps.knowledgeFor || defaultKnowledgeFor)(tenantId, roleKey);
  const times = posts.map((p) => Date.parse(p.at)).sort((a, b) => a - b);
  const from = new Date(times[0]).toISOString();
  const to = new Date(now).toISOString();
  const body = learningsBody({
    existing: known?.ok ? known.knowledge.learnings_md : null,
    findings, metricWords: results.metricWords, from, to, sample: posts.length,
  });
  const stored = await (deps.propose || defaultPropose)(tenantId, roleKey, {
    kind: 'learnings',
    body_md: body,
    reason: `The weekly review of ${posts.length} published posts found ${findings.length === 1 ? 'a clear difference' : `${findings.length} clear differences`} in the results.`,
    evidence_json: {
      period: { from, to }, metric: results.metricWords, sample_size: posts.length,
      min_per_group: MIN_PER_GROUP, clear_ratio: CLEAR_RATIO, clear_min_gap: CLEAR_MIN_GAP, findings,
    },
  });
  if (!stored?.ok) return { tenantId, roleKey, outcome: 'not_stored', findings };
  return { tenantId, roleKey, outcome: 'proposed', findings };
}

/** Every business with something published recently, every content role. */
export async function runLearningReview(pool, { log = () => {}, deps = {} } = {}) {
  const r = await pool.request().input('days', sql.Int, REVIEW_DAYS).query(`
    SELECT DISTINCT tenant_id,
           CASE WHEN content_type = 'blog_post' THEN 'arion.blog' ELSE 'arion.social' END AS role_key
      FROM arion.content_agent_output
     WHERE (published_at IS NOT NULL OR (scheduled_social_post_id IS NOT NULL AND scheduled_social_post_id NOT LIKE 'claim:%'))
       AND created_at >= DATEADD(DAY, -@days, SYSDATETIMEOFFSET())`);
  const summary = { reviewed: 0, proposed: 0, results: [], more: false, notes: [] };
  for (const row of r.recordset || []) {
    try {
      const out = await reviewRole({ pool, tenantId: String(row.tenant_id), roleKey: row.role_key, deps });
      summary.reviewed += 1;
      if (out.outcome === 'proposed') summary.proposed += 1;
      summary.results.push({ tenantId: out.tenantId, roleKey: out.roleKey, outcome: out.outcome, sample: out.sample ?? null });
      log(`${row.tenant_id} ${row.role_key}: ${out.outcome}`);
    } catch (err) {
      summary.notes.push(`${row.tenant_id} ${row.role_key}: ${err.message}`);
    }
  }
  return summary;
}

export default { MIN_PER_GROUP, CLEAR_RATIO, CLEAR_MIN_GAP, slotOf, weekKey, findGroups, learningsBody, readResults, reviewRole, runLearningReview };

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
import { localParts, DEFAULT_TZ } from '../businessTimeZone.js';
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

/** "Clear": better by CLEAR_RATIO times AND by CLEAR_MIN_GAP on average. PURE. */
export function isClear(better, weaker) {
  return better - weaker >= CLEAR_MIN_GAP && better >= weaker * CLEAR_RATIO;
}

/**
 * The clear differences in a set of posts. PURE.
 * @param {Array<{ at: string, label?: string, value: number }>} posts
 * @returns {Array<{ dim, best: {key,n,mean}, worst: {key,n,mean}, groups: Array<{key,n,mean}> }>}
 */
export function findGroups(posts, { timeZone = DEFAULT_TZ, minPerGroup = MIN_PER_GROUP } = {}) {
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
    if (!isClear(best.mean, worst.mean)) continue;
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

// ── Days and times to try (Brandon 31 Oct 2026: "Each role should have it's
// own schedule and the the agents should tell you which ones are performing
// better and suggest new days/times for posts if they want to test different
// performance") ──────────────────────────────────────────────────────────────
//
// The same findings, turned into a SUGGESTION of when the role writes, for
// the owner to approve or set aside (platform-api lib/team/learning.js
// planSuggestions: a day or time is never changed by the role itself; a value
// already waiting for the owner is not suggested again). Only the review's own
// rule makes one: at least MIN_PER_GROUP posts in each group compared, the
// better one CLEAR_RATIO times the other AND CLEAR_MIN_GAP more on average
// (isClear). The role's current day (or time of day) is the group compared
// when it has enough posts of its own; otherwise the weakest group is. Too
// few posts, a difference that is not clear, or a role already on the better
// day or time of day: no suggestion.
//
// Which setting moves when a post goes out:
//   Blog Posts    run_day / run_time: an Automatic post goes on the website as
//                 the role writes it (lib/contentAgent/runner.js sendInAdvance).
//   Social Media  post_time: the time of day a post goes out ("Time of day it
//                 goes out"); run_day: the day it writes, and a post goes out
//                 the NEXT day at post_time (runner.js nextDayAt), so the day
//                 suggested is the day before the better weekday.
// A day is not suggested to a role on a monthly schedule or "Only when I ask"
// (its posts are not on its run day); Blog Posts' time is not suggested on
// "Only when I ask" (it writes when asked).

export const TIMING_VARS = Object.freeze({
  'arion.blog': { day: 'run_day', time: 'run_time', dayBefore: false },
  'arion.social': { day: 'run_day', time: 'post_time', dayBefore: true },
});
const METRIC_NOUN = Object.freeze({ 'arion.blog': 'search clicks', 'arion.social': 'engagements' });
const DAYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const NO_DAY_REPEATS = Object.freeze(['ask', 'monthly_weekday', 'monthly_day']);
const WEEK_MS = 7 * 86400e3;

const shiftDay = (key, by) => {
  const i = DAYS.indexOf(String(key || '').toLowerCase().slice(0, 3));
  return i < 0 ? null : DAYS[(i + by + 7) % 7];
};
const hourOf = (hhmm) => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) : null;
};
/** 9 -> "9 AM", 13 -> "1 PM", 0 -> "12 AM". PURE. */
export function hourWords(h) {
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
}
const num = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * One comparison in plain words: "Thursday posts got 2.1x the search clicks
 * of Monday posts over the last 8 weeks (14 posts each)". PURE.
 */
export function comparisonWords({ better, weaker, noun, weeks, name }) {
  const counts = better.n === weaker.n
    ? `${better.n} posts each`
    : `${better.n} ${name(better.key)} posts, ${weaker.n} ${name(weaker.key)} posts`;
  const span = `over the last ${weeks} week${weeks === 1 ? '' : 's'}`;
  if (!(weaker.mean > 0)) {
    return `${cap(name(better.key))} posts averaged ${num(better.mean)} ${noun} each and ${name(weaker.key)} posts none ${span} (${counts})`;
  }
  const ratio = Math.round((better.mean / weaker.mean) * 10) / 10;
  return `${cap(name(better.key))} posts got ${num(ratio)}x the ${noun} of ${name(weaker.key)} posts ${span} (${counts})`;
}

/**
 * The day and/or time this role's own results say to try, as proposals for
 * detail.learn ({ var, value, reason, evidence }); none when the numbers do
 * not clearly say so (see above). PURE.
 * @param {object} p
 * @param {string} p.roleKey   arion.blog | arion.social
 * @param {Array<{ at, value }>} p.posts  the role's published posts and their results (readResults)
 * @param {string} p.timeZone  the business's clock
 * @param {object} p.vars      the role's settings now (run_day, run_time, post_time, schedule_repeat)
 * @param {Date}   [p.now]
 */
export function timingSuggestion({ roleKey, posts = [], timeZone = DEFAULT_TZ, vars = {}, now = new Date(), minPerGroup = MIN_PER_GROUP } = {}) {
  const which = TIMING_VARS[roleKey];
  if (!which) return [];
  const usable = (Array.isArray(posts) ? posts : [])
    .filter((p) => p && p.at && Number.isFinite(Date.parse(p.at)) && Number.isFinite(Number(p.value)))
    .map((p) => ({ at: new Date(p.at).toISOString(), value: Number(p.value) }));
  if (usable.length < minPerGroup * 2) return [];
  const findings = findGroups(usable, { timeZone, minPerGroup });
  const first = Math.min(...usable.map((p) => Date.parse(p.at)));
  const weeks = Math.max(1, Math.ceil((new Date(now).getTime() - first) / WEEK_MS));
  const noun = METRIC_NOUN[roleKey];
  const repeat = String(vars?.schedule_repeat || '');
  const out = [];

  /** The better group against the role's own group when it has enough posts, else the weakest. */
  const compare = (f, currentKey) => {
    const mine = currentKey ? f.groups.find((g) => g.key === currentKey) : null;
    if (mine && mine.key === f.best.key) return null; // already on the better one
    if (mine) return isClear(f.best.mean, mine.mean) ? mine : null;
    return f.worst;
  };
  const lines = (f, name) => f.groups.map((g) => `${cap(name(g.key))}: ${g.n} posts, ${num(g.mean)} ${noun} each on average`);

  // The day.
  const day = findings.find((f) => f.dim === 'weekday');
  if (day && !NO_DAY_REPEATS.includes(repeat)) {
    const name = (k) => DAY_WORDS[k] || k;
    const runDay = shiftDay(vars?.run_day, 0);
    const postsOn = runDay ? (which.dayBefore ? shiftDay(runDay, 1) : runDay) : null;
    const weaker = compare(day, postsOn);
    const value = which.dayBefore ? shiftDay(day.best.key, -1) : day.best.key;
    if (weaker && value) {
      const said = comparisonWords({ better: day.best, weaker, noun, weeks, name });
      const how = which.dayBefore ? ` Social posts go out the day after they are written, so writing on ${name(value)} puts them on ${name(day.best.key)}.` : '';
      out.push({ var: which.day, value, reason: `${said}.${how}`, evidence: lines(day, name) });
    }
  }

  // The time of day.
  const slot = findings.find((f) => f.dim === 'slot');
  if (slot && !(which.time === 'run_time' && repeat === 'ask')) {
    const name = (k) => String(k);
    const nowHour = hourOf(vars?.[which.time]);
    const weaker = compare(slot, nowHour === null ? null : slotOf(nowHour));
    // The hour most of the better slot's posts went out at (the earliest of a tie).
    const hours = new Map();
    for (const p of usable) {
      const h = localParts(p.at, timeZone).hour;
      if (slotOf(h) === slot.best.key) hours.set(h, (hours.get(h) || 0) + 1);
    }
    const hour = [...hours.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    if (weaker && hour !== undefined) {
      const said = comparisonWords({ better: slot.best, weaker, noun, weeks, name });
      out.push({
        var: which.time,
        value: `${String(hour).padStart(2, '0')}:00`,
        reason: `${said}; most of the ${slot.best.key} posts went out around ${hourWords(hour)}.`,
        evidence: lines(slot, name),
      });
    }
  }
  return out;
}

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
               WHERE o.tenant_id = @t AND o.content_type IN ('social_post','social_carousel','social_reel')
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

export default { MIN_PER_GROUP, CLEAR_RATIO, CLEAR_MIN_GAP, isClear, slotOf, weekKey, findGroups, learningsBody, timingSuggestion, comparisonWords, hourWords, TIMING_VARS, readResults, reviewRole, runLearningReview };

// lib/socialPlan/week.js - a week of social drafts, one week ahead (IDA runs your
// social media, approved 16 Nov 2026):
//
//   question 4  "Drafts written one week ahead on the day you pick; the month's topic
//               list stays on the Plan tab; Write now stays." The role's own schedule
//               (run_day / run_time, the OWNER'S settings: platform lib/team/roleSchedule.js)
//               fires the role; with SOCIAL_WEEK_AHEAD on, a weekly Social Media run
//               writes NEXT WEEK'S rows of the month plan (the same planner as "Plan next
//               month", the same writer as "Write these drafts"). Nothing here sets a day,
//               a time or a switch (memory feedback_never_set_agent_cadence).
//   question 7  "Approve the week": every waiting draft of the week approved at once, each
//               going out at its planned time on its planned accounts (the same approval and
//               the same hand-off as Needs you's Approve).
//   question 8  the same drafts are read by Social Hub > Drafts, Ask IDA > Needs you and Home.
//   question 10 the week's usage in plain words: "about N% of this month's IDA Advanced usage",
//               estimated from this business's own recent social drafts, never units.
//
// The pure helpers are tested on their own; the rest reads arion's own tables only,
// for the business asked about (tenant_id = @t on every statement).

import sql from 'mssql';
import { localParts, localToUtc, whenWords } from '../businessTimeZone.js';

const ON = new Set(['1', 'on', 'true', 'yes']);
/** Question 4's switch (off by default: the weekly run writes as it does today). PURE given env. */
export function weekAheadOn(env = process.env) {
  return ON.has(String(env.SOCIAL_WEEK_AHEAD || '').trim().toLowerCase());
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** 'YYYY-MM-DD' plus n days. PURE. */
export function addDays(ymd, n) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return t.toISOString().slice(0, 10);
}

/**
 * The week after the one `now` is in, Monday to Sunday, on the business's clock:
 * { start, end, days: [7 x 'YYYY-MM-DD'], months: ['YYYY-MM' ...] }. With `start`, that week. PURE.
 */
export function weekOf(now, tz, start = null) {
  let monday = start;
  if (!monday || !/^\d{4}-\d{2}-\d{2}$/.test(monday)) {
    const today = localParts(now, tz);
    const idx = WEEKDAYS.indexOf(today.weekday);
    monday = addDays(today.date, 7 - (idx < 0 ? 0 : idx));
  }
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  return { start: days[0], end: days[6], days, months };
}

/** "Week of Mon 23 Nov". PURE. */
export function weekWords(start, tz) {
  const at = localToUtc(tz, start, '12:00');
  const w = at ? whenWords(at, tz) : null;
  return w ? `Week of ${w.replace(/,\s*\d{2}:\d{2}$/, '')}` : `Week of ${start}`;
}

/** Is a plan row's moment inside the week (on the business's clock)? PURE. */
export function inWeek(plannedAt, week, tz) {
  return week.days.includes(localParts(plannedAt, tz).date);
}

export const WEEK_WORDS = Object.freeze({
  planned: (n, week) => `Planned ${n} ${n === 1 ? 'post' : 'posts'} for the ${week.toLowerCase()}. ${n === 1 ? 'Its draft is' : 'Their drafts are'} being written one at a time and ${n === 1 ? 'waits' : 'wait'} for your OK in Social Hub > Drafts.`,
  already: (week) => `The ${week.toLowerCase()} is already written. Its drafts wait for your OK in Social Hub > Drafts.`,
  nothing: (week) => `Your plan has nothing for the ${week.toLowerCase()}.`,
  approved: (n, failed) => `${n ? `Approved ${n} ${n === 1 ? 'post' : 'posts'}; each goes out at its planned time.` : 'Nothing was approved.'}${failed ? ` ${failed} could not be scheduled: ${failed === 1 ? 'it waits' : 'they wait'} in Drafts with the reason.` : ''}`,
  noneWaiting: 'Nothing for that week is waiting for your OK.',
});

/**
 * Next week's social posts, planned and written: the month plan's rows of that week
 * (the month planned first when it has no rows yet), each written into Needs you.
 * @param {object} ctx  the role run (pool, tenantId)
 * @param {object} over seams: proposePlan, writeItems, listPlan, timeZoneFor, briefFor, now
 * @returns {Promise<{ refs: [], nothing: string } | { fail } | { fallThrough: true, why }>}
 */
export async function planNextWeek(ctx, over = {}) {
  const imp = async (name, path) => over[name] || (await import(path))[name];
  const proposePlan = await imp('proposePlan', '../contentPlan/planner.js');
  const writeItems = await imp('writeItems', '../contentPlan/writer.js');
  const listPlan = await imp('listPlan', '../contentPlan/store.js');
  const timeZoneFor = await imp('timeZoneFor', '../contentPlan/layers.js');
  const briefFor = over.briefFor || (await import('../teamSeam.js')).briefFor;
  const read = await briefFor(ctx.tenantId).catch(() => null);
  const tz = await timeZoneFor(ctx.pool, ctx.tenantId, read?.ok ? read.brief : null);
  const now = over.now ? over.now() : new Date();
  const week = weekOf(now, tz);
  const label = weekWords(week.start, tz);
  const roleKey = 'arion.social';
  let rows = [];
  for (const month of week.months) {
    let items = await listPlan(ctx.pool, { tenantId: ctx.tenantId, month, roleKey });
    if (!items.length) {
      try {
        items = (await proposePlan({ pool: ctx.pool, tenantId: ctx.tenantId, userId: null, roleKey, month })).items || [];
      } catch (err) {
        // No Social plan yet: the weekly run writes as it always has.
        if (err?.code === 'no_playbook') return { fallThrough: true, why: 'no_plan' };
        if (err?.code === 'empty_plan') continue;
        return { fail: { error: String(err?.code || 'plan_failed'), message: err?.message || 'The week could not be planned just now.', retry: !(err?.status >= 400 && err?.status < 500) } };
      }
    }
    rows.push(...items.filter((i) => i.status !== 'removed' && inWeek(i.planned_at, week, tz)));
  }
  if (!rows.length) return { refs: [], nothing: WEEK_WORDS.nothing(label) };
  const ids = rows.filter((i) => i.status === 'proposed').map((i) => i.item_id);
  if (!ids.length) return { refs: [], nothing: WEEK_WORDS.already(label) };
  const out = await writeItems({ pool: ctx.pool, tenantId: ctx.tenantId, itemIds: ids });
  out.done?.catch?.((e) => console.error(`[social-week] ${ctx.tenantId}: writing ${label} stopped: ${e.message}`));
  return { refs: [], nothing: WEEK_WORDS.planned(out.accepted.length, label) };
}

// -- the week's drafts (Social Hub > Drafts, Ask IDA > Needs you, Home) ---------------------------

/** A content type in words. PURE. */
export function kindWords(contentType) {
  return contentType === 'social_reel' ? 'reel' : contentType === 'social_carousel' ? 'carousel' : 'post';
}

/** "3 reels, 1 post, 1 for you to write". PURE. */
export function weekCountWords(drafts) {
  const n = (k) => drafts.filter((d) => d.kind === k && !d.yours).length;
  const parts = [];
  for (const k of ['reel', 'post', 'carousel']) {
    const c = n(k);
    if (c) parts.push(`${c} ${k}${c === 1 ? '' : 's'}`);
  }
  const yours = drafts.filter((d) => d.yours).length;
  if (yours) parts.push(`${yours} for you to write`);
  return parts.join(', ') || 'nothing yet';
}

/**
 * The week's use of IDA Advanced in plain words (question 10). share = percent of this month (2 places)
 * or null when the month is not known. AI pictures add their own line. PURE.
 */
export function usageWords({ share = null, aiPictureShare = null, estimate = false }) {
  const pct = (v) => (v < 1 ? (v <= 0 ? 'none' : 'less than 1%') : `about ${Math.round(v)}%`);
  const first = share == null
    ? `${estimate ? 'Writing next week' : 'Writing this week'} uses a little of this month's IDA Advanced usage.`
    : `${estimate ? 'Writing next week: ' : 'Writing this week used '}${pct(share)} of this month's IDA Advanced usage.`;
  const lines = [first, 'Reels and pictures made by Canvas Studio count as part of the same IDA job.'];
  if (aiPictureShare != null && aiPictureShare > 0) lines.push(`AI pictures: ${pct(aiPictureShare)} more.`);
  return lines.join(' ');
}

/** Would this week use more than the plan's "ask me above" number (question 10)? PURE. */
export function overAskAbove(share, askAbove) {
  return askAbove != null && share != null && share > askAbove;
}

/**
 * One draft as the week card shows it. PURE over the row.
 * yours: a post the owner writes (the plan row asked for the owner's own words), never IDA's words.
 */
export function draftView(row, tz, { imageUrl = null, videoUrl = null } = {}) {
  let captions = null;
  try { captions = row.captions_json ? JSON.parse(row.captions_json) : null; } catch { captions = null; }
  let screens = [];
  try { const r = row.reel_json ? JSON.parse(row.reel_json) : null; screens = Array.isArray(r?.screens) ? r.screens.map(String) : []; } catch { screens = []; }
  let channels = [];
  try { const c = JSON.parse(row.channels_json || '[]'); channels = Array.isArray(c) ? c.map((x) => String(x).toLowerCase()).filter((x) => x && x !== 'website') : []; } catch { channels = []; }
  const kind = kindWords(row.content_type);
  const yours = row.status === 'questions' || ((row.owner_input === true || row.owner_input === 1) && !row.output_id);
  const status = row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:') ? 'scheduled'
    : row.review_status === 'rejected' ? 'skipped'
      : ['approved', 'edited'].includes(row.review_status) ? 'approved'
        : row.output_id ? 'waiting' : row.status === 'failed' ? 'failed' : 'writing';
  return {
    item_id: row.item_id ? String(row.item_id).toLowerCase() : null,
    output_id: row.output_id ? String(row.output_id).toLowerCase() : null,
    kind, yours, status,
    series: row.label || null,
    topic: row.topic || null,
    title: row.title || row.topic || null,
    planned_at: row.planned_at ? new Date(row.planned_at).toISOString() : null,
    when_words: row.planned_at ? whenWords(row.planned_at, tz) : null,
    screens,
    caption: row.body_markdown_final || row.body_markdown || null,
    captions,
    channels,
    tiktok: channels.includes('tiktok'),
    image_url: imageUrl,
    video_url: videoUrl,
    visual_by: row.visual_by || null,
    visual_note: row.visual_note || null,
    prompt: yours ? (row.brief || row.topic || null) : null,
    handoff_error: row.handoff_error_plain || null,
  };
}

export default { weekAheadOn, addDays, weekOf, weekWords, inWeek, WEEK_WORDS, planNextWeek, kindWords, weekCountWords, usageWords, overAskAbove, draftView };

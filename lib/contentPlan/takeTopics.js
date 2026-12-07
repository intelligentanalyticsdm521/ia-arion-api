// lib/contentPlan/takeTopics.js - the owner's Take topics for a month
// (D-IDA-CONTENT-PLAN-NOT-IN-CHAT, 20 Nov 2026).
//
// IA's Blog Playbook v2 (Brandon, 20 Nov 2026): "Brandon's Take = 3 to 5 topics
// -> picks 2 to 3 -> articles -> 5 to 8 questions -> re-write". The month planner
// left the Take rows as "Topic TBD: propose 3-5 options", and nothing offered
// them. Now:
//   offerTakeTopics  ARION offers 3 to 5 topics for the month's Take rows, ONE
//                    model call, kept in arion.content_plan_take_topics so it is
//                    never paid twice (migration 177). Nothing else changes.
//   pickTakeTopics   the owner picks 2 or 3: the picks fill the month's Take rows
//                    in date order (topic, keyword, the angle first in the brief);
//                    a third pick with only two Take rows adds a Take row on a free
//                    weekday at the Take rows' time; Take rows left over are
//                    removed (the owner picked how many Takes the month has).
//                    Rows already written are never touched.
//   unpickedTakes    the write route holds a Take row back until the month's
//                    topics are picked ("Pick your Take topics first").
// A Take row is any row whose label names an owner's Take (takeDays.isTakeRow);
// nothing here is one business's.

import sql from 'mssql';
import { askForJson as defaultAsk, PlanError } from './modelCall.js';
import { loadLayers as defaultLoadLayers } from './layers.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { listPlan as defaultList, updateItem as defaultUpdate, addPlanItems as defaultAdd } from './store.js';
import { isTakeRow, isTakeDayPost, takesOf } from './takeDays.js';
import { businessLayerLines } from '../contentAgent/drafting.js';
import { localParts, localToUtc } from '../businessTimeZone.js';

export const TAKE_OFFER = Object.freeze({ min: 3, max: 5 });
export const TAKE_PICK = Object.freeze({ min: 2, max: 3 });
const BRIEF_MAX = 4000;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const TAKE_WORDS = Object.freeze({
  notReady: "Take topics aren't switched on for your account yet.",
  noTakes: 'This month has no Take rows, so there are no Take topics to pick.',
  noPlaybook: 'ARION - Blog has no Playbook yet, so it cannot suggest Take topics.',
  unreadable: "ARION's topics couldn't be read this time. Nothing was saved. Try again.",
  notOffered: 'ARION has not suggested Take topics for this month yet.',
  pickCount: (min, max) => `Pick ${min} or ${max} topics.`,
  badPick: "That topic isn't one of the ones offered.",
  pickFirst: "This row is a Take, and its topic is yours to pick first: pick 2 or 3 of ARION's Take topics in the Ask IDA chat where the month was planned.",
  noTopicYet: "This row is a Take and ARION hasn't suggested this month's Take topics yet, so it has no topic to write. Ask IDA for this month's Take topics, then ask again.",
  noDay: 'There is no free weekday left this month for another Take, so pick 2.',
});

/* ── the table (migration 177) ─────────────────────────────────────────── */

let _ready = null;
/** Is migration 177 on this database? Remembered once true. */
export async function takeTopicsReady(pool) {
  if (_ready === true) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN OBJECT_ID('arion.content_plan_take_topics', 'U') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _ready = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _ready = false; }
  return _ready;
}
/** For tests. */
export function _setTakeTopicsReady(v) { _ready = v; }

const parse = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };

/** The month's offer: { options: [{ title, keyword, angle }], picked: [n] | null } or null. */
export async function readTakeTopics(pool, { tenantId, month }) {
  if (!(await takeTopicsReady(pool))) return null;
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('m', sql.Char(7), month)
    .query('SELECT options_json, picked_json FROM arion.content_plan_take_topics WHERE tenant_id = @t AND plan_month = @m');
  const row = r.recordset?.[0];
  if (!row) return null;
  const picked = parse(row.picked_json, null);
  return { options: cleanOptions(parse(row.options_json, [])), picked: Array.isArray(picked) ? picked.filter(Number.isInteger) : null };
}

async function saveOffer(pool, { tenantId, month, options }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('m', sql.Char(7), month)
    .input('o', sql.NVarChar(sql.MAX), JSON.stringify(options))
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.content_plan_take_topics WHERE tenant_id = @t AND plan_month = @m)
              INSERT INTO arion.content_plan_take_topics (tenant_id, plan_month, options_json) VALUES (@t, @m, @o)`);
}

async function savePicked(pool, { tenantId, month, picked }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('m', sql.Char(7), month)
    .input('p', sql.NVarChar(400), JSON.stringify(picked))
    .query('UPDATE arion.content_plan_take_topics SET picked_json = @p, updated_at = SYSDATETIMEOFFSET() WHERE tenant_id = @t AND plan_month = @m');
}

/* ── PURE helpers ──────────────────────────────────────────────────────── */

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The model's topics, cleaned: title, keyword, angle; no blanks, no repeats, at most TAKE_OFFER.max. PURE. */
export function cleanOptions(list) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const title = clip(x?.title, 300);
    const keyword = clip(x?.keyword, 200) || title.toLowerCase().slice(0, 200);
    const angle = clip(x?.angle, 600);
    const k = title.toLowerCase();
    if (!title || seen.has(k)) continue;
    seen.add(k);
    out.push({ title, keyword, angle });
    if (out.length >= TAKE_OFFER.max) break;
  }
  return out;
}

/** The month's Take rows still open to a topic (proposed), in date order. PURE. */
export function takeSlots(items) {
  return (Array.isArray(items) ? items : [])
    .filter((i) => i && i.status === 'proposed' && isTakeRow(i) && i.role_key !== 'arion.social')
    .sort((a, b) => Date.parse(a.planned_at || 0) - Date.parse(b.planned_at || 0));
}

/** The picks, checked: { picks: [n] } or { problem }. PURE. */
export function readPicks(picks, options) {
  const list = Array.isArray(picks) ? picks.map(Number) : [];
  if (list.some((n) => !Number.isInteger(n) || n < 0 || n >= options.length)) return { problem: TAKE_WORDS.badPick };
  const unique = [...new Set(list)];
  if (unique.length < TAKE_PICK.min || unique.length > TAKE_PICK.max) return { problem: TAKE_WORDS.pickCount(TAKE_PICK.min, TAKE_PICK.max) };
  return { picks: unique };
}

/**
 * The day for one more Take: a weekday of the month, after tomorrow, with no blog row on it, as far as
 * possible from the month's other Take days; at the Take rows' own time. ISO, or null when none is free. PURE.
 */
export function extraTakeAt({ month, tz, items, time = '09:00', now = new Date() }) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = localParts(now, tz).date;
  const used = new Set((items || []).filter((i) => i.status !== 'removed' && i.planned_at).map((i) => localParts(i.planned_at, tz).date));
  const takeDays = (items || []).filter((i) => i.status !== 'removed' && i.planned_at && isTakeRow(i)).map((i) => Date.parse(`${localParts(i.planned_at, tz).date}T00:00:00Z`));
  let best = null;
  let bestGap = -1;
  for (let d = 1; d <= days; d += 1) {
    const ymd = `${month}-${String(d).padStart(2, '0')}`;
    if (ymd <= today) continue;
    const wd = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6 || used.has(ymd)) continue;
    const at = Date.parse(`${ymd}T00:00:00Z`);
    const gap = takeDays.length ? Math.min(...takeDays.map((t) => Math.abs(t - at))) : 0;
    if (gap > bestGap) { best = ymd; bestGap = gap; }
  }
  return best ? localToUtc(tz, best, time) : null;
}

/** A Take row's brief with the picked angle first (within 4,000). PURE. */
export function briefWithAngle(brief, option) {
  const lead = [`The owner picked this Take topic: ${option.title}.`, option.angle].filter(Boolean).join(' ');
  const rest = String(brief || '').trim();
  return [lead, rest].filter(Boolean).join('\n\n').slice(0, BRIEF_MAX);
}

function systemPrefix({ layers, label }) {
  return [
    `You suggest topics for "${label}": the owner's own opinion pieces on one small business's blog, written WITH the owner (the agent drafts, asks the owner 5 to 8 questions, then rewrites with their answers).`,
    'The playbook below says what this series is and which subjects it covers. Follow it. Never write the owner\'s opinion for them: each topic is a question or subject the owner has a view on, not the view itself.',
    `Offer ${TAKE_OFFER.min} to ${TAKE_OFFER.max} distinct topics, each different in subject. Never repeat a topic already covered.`,
    ...businessLayerLines(layers),
    '',
    'OUTPUT CONTRACT: return a single JSON object and nothing else:',
    '{ "topics": [{ "title": string (one line), "keyword": string (the main search phrase), "angle": string (one or two sentences: why it fits this month and what the owner would weigh in on) }] }',
  ].join('\n');
}

function userTurn({ month, slots, covered }) {
  const lines = [`THE MONTH: ${month}`, `THE PLAN HAS ${slots.length} ${slots.length === 1 ? 'SLOT' : 'SLOTS'} FOR THIS SERIES. What the plan says about them:`];
  for (const s of slots) lines.push(`- ${clip(s.topic, 200)}${s.brief ? ` | ${clip(s.brief, 1200)}` : ''}`);
  if (covered.length) {
    lines.push('', 'ALREADY COVERED (never offer these again):');
    for (const c of covered.slice(0, 80)) lines.push(`- ${clip(c.title || c.topic || c.keyword, 160)}`);
  }
  lines.push('', `Offer ${TAKE_OFFER.min} to ${TAKE_OFFER.max} topics now. Return only the JSON object.`);
  return lines.join('\n');
}

const SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['topics'],
  properties: { topics: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'keyword', 'angle'], properties: { title: { type: 'string' }, keyword: { type: 'string' }, angle: { type: 'string' } } } } },
});

/* ── offer and pick ────────────────────────────────────────────────────── */

const inFlight = new Map();

/**
 * ARION's 3 to 5 Take topics for the month (kept; asked once).
 * @returns {Promise<{ month, options, picked, slots, label }>}  slots: the Take rows open to a topic
 * @throws {PlanError}
 */
export async function offerTakeTopics({ pool, tenantId, userId = null, month, deps = {} }) {
  if (!MONTH.test(String(month || ''))) throw new PlanError('Choose the month as YYYY-MM.', 'bad_month', 400);
  if (!(await (deps.ready || takeTopicsReady)(pool))) throw new PlanError(TAKE_WORDS.notReady, 'not_ready', 503);
  const list = deps.list || defaultList;
  const items = await list(pool, { tenantId, month, roleKey: 'arion.blog' });
  const slots = takeSlots(items);
  const label = slots[0]?.label || items.find((i) => isTakeRow(i))?.label || null;
  const kept = await (deps.read || readTakeTopics)(pool, { tenantId, month });
  if (kept) return { month, ...kept, slots: slots.length, label };
  if (!slots.length) return { month, options: [], picked: null, slots: 0, label };

  const key = `${String(tenantId).toLowerCase()}:${month}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const run = (async () => {
    const read = await (deps.briefFor || seamBriefFor)(tenantId);
    if (!read || read.ok !== true || !read.brief) throw new PlanError("ARION couldn't read Your business just now. Try again in a minute.", 'brief_unreadable', 503);
    const layers = await (deps.loadLayers || defaultLoadLayers)({ pool, tenantId, roleKey: 'arion.blog', brief: read.brief });
    if (!layers?.knowledge?.ok || !layers.knowledge.playbookMd) throw new PlanError(TAKE_WORDS.noPlaybook, 'no_playbook', 409);
    const { json } = await (deps.askForJson || defaultAsk)({
      pool, tenantId, userId, roleKey: 'arion.blog', purpose: 'content_plan_take_topics',
      systemPrefix: systemPrefix({ layers, label: label || "The owner's Take" }),
      userTurn: userTurn({ month, slots, covered: [...(layers.covered || []), ...items.filter((i) => !isTakeRow(i)).map((i) => ({ title: i.topic }))] }),
      maxTokens: 3000, jsonSchema: SCHEMA,
    });
    const options = cleanOptions(json?.topics);
    if (options.length < TAKE_OFFER.min) throw new PlanError(TAKE_WORDS.unreadable, 'too_few_topics', 502);
    await (deps.saveOffer || saveOffer)(pool, { tenantId, month, options });
    const saved = await (deps.read || readTakeTopics)(pool, { tenantId, month });
    return { month, ...(saved || { options, picked: null }), slots: slots.length, label };
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

/**
 * The owner's 2 or 3 picks fill the month's Take rows (see the head).
 * @returns {Promise<{ month, picked, items }>}  items: the month's blog plan after the change
 * @throws {PlanError}
 */
export async function pickTakeTopics({ pool, tenantId, month, picks, tz, now = new Date(), deps = {} }) {
  if (!MONTH.test(String(month || ''))) throw new PlanError('Choose the month as YYYY-MM.', 'bad_month', 400);
  if (!(await (deps.ready || takeTopicsReady)(pool))) throw new PlanError(TAKE_WORDS.notReady, 'not_ready', 503);
  const offer = await (deps.read || readTakeTopics)(pool, { tenantId, month });
  if (!offer || !offer.options.length) throw new PlanError(TAKE_WORDS.notOffered, 'not_offered', 409);
  const checked = readPicks(picks, offer.options);
  if (checked.problem) throw new PlanError(checked.problem, 'bad_picks', 400);
  const list = deps.list || defaultList;
  const update = deps.updateItem || defaultUpdate;
  const add = deps.addPlanItems || defaultAdd;
  const items = await list(pool, { tenantId, month, roleKey: 'arion.blog' });
  const slots = takeSlots(items);
  if (!slots.length) throw new PlanError(TAKE_WORDS.noTakes, 'no_takes', 409);
  const chosen = checked.picks.map((n) => offer.options[n]);

  for (let i = 0; i < slots.length; i += 1) {
    const row = slots[i];
    const id = row.id || row.item_id;
    if (i < chosen.length) {
      const o = chosen[i];
      await update(pool, { tenantId, itemId: id, expectedStatus: 'proposed', fields: { topic: o.title, keyword: o.keyword, brief: briefWithAngle(row.brief, o), owner_input: true } });
    } else {
      await update(pool, { tenantId, itemId: id, expectedStatus: 'proposed', fields: { status: 'removed' } });
    }
  }
  if (chosen.length > slots.length) {
    const model = slots[slots.length - 1];
    const time = localParts(model.planned_at, tz).time;
    let known = items;
    const extra = [];
    for (const o of chosen.slice(slots.length)) {
      const at = extraTakeAt({ month, tz, items: known, time, now });
      if (!at) throw new PlanError(TAKE_WORDS.noDay, 'no_free_day', 409);
      const row = { planned_at: at, content_type: model.content_type || 'blog_post', label: model.label, topic: o.title, keyword: o.keyword, brief: briefWithAngle(model.brief, o), website: model.website || null, channels: [], owner_input: true };
      extra.push(row);
      known = [...known, { ...row, status: 'proposed' }];
    }
    await add(pool, { tenantId, roleKey: 'arion.blog', month, items: extra });
  }
  await (deps.savePicked || savePicked)(pool, { tenantId, month, picked: checked.picks });
  const after = await list(pool, { tenantId, month, roleKey: 'arion.blog' });
  // The Social plan's Take-day posts follow the pick (20 Nov re-click: a "Topic TBD" Take-day post stayed after the pick):
  // a post on a picked Take's day names it; a post on a Take day that was removed goes; a new Take day gets its post.
  await (deps.syncTakeDays || syncTakeDays)({ pool, tenantId, month, tz, slots, chosen, after, now, deps }).catch((err) => console.warn(`[take-topics] ${tenantId} ${month} Take-day posts not synced: ${err.message}`));
  return { month, picked: checked.picks, items: after };
}

/** Day of an instant on the business clock. */
const dayOf = (at, tz) => localParts(at, tz).date;

/** Keep the Social plan's proposed Take-day posts in step with the picked Takes (see pickTakeTopics). */
export async function syncTakeDays({ pool, tenantId, month, tz, slots, chosen, after, now = new Date(), deps = {} }) {
  const list = deps.list || defaultList;
  const update = deps.updateItem || defaultUpdate;
  const social = (await list(pool, { tenantId, month, roleKey: 'arion.social' })).filter((i) => i.status === 'proposed' && isTakeDayPost(i));
  const kept = new Map();
  const gone = new Set();
  slots.forEach((row, i) => { if (i < chosen.length) kept.set(dayOf(row.planned_at, tz), chosen[i]); else gone.add(dayOf(row.planned_at, tz)); });
  for (const post of social) {
    const d = dayOf(post.planned_at, tz);
    const id = post.id || post.item_id;
    if (kept.has(d)) {
      const o = kept.get(d);
      await update(pool, { tenantId, itemId: id, expectedStatus: 'proposed', fields: { topic: `Promote the Take: ${o.title}`.slice(0, 300), keyword: o.keyword } });
    } else if (gone.has(d)) {
      await update(pool, { tenantId, itemId: id, expectedStatus: 'proposed', fields: { status: 'removed' } });
    }
  }
  if (chosen.length > slots.length) {
    const read = await (deps.briefFor || seamBriefFor)(tenantId).catch(() => null);
    const { addTakePostsToSocial } = await import('./planner.js');
    await (deps.addTakePostsToSocial || addTakePostsToSocial)({ pool, tenantId, month, takes: takesOf(after, tz), tz, brief: read?.ok ? read.brief : null, now, deps: {} });
  }
}

/**
 * The rows "Write these drafts" must hold back: proposed Take rows of a month whose topics were offered and
 * not picked yet, or never offered. [] when the table is not there (nothing is blocked before migration 177).
 * rows: the rows as read (getItem). @returns {Promise<string[]>} their ids (lower case)
 */
export async function unpickedTakes(pool, { tenantId, rows, deps = {} }) {
  if (!(await (deps.ready || takeTopicsReady)(pool))) return [];
  const out = [];
  const byMonth = new Map();
  for (const r of rows) {
    if (!r || r.status !== 'proposed' || r.role_key !== 'arion.blog' || !isTakeRow(r)) continue;
    const month = r.plan_month;
    if (!byMonth.has(month)) byMonth.set(month, await (deps.read || readTakeTopics)(pool, { tenantId, month }));
    const offer = byMonth.get(month);
    if (!offer?.picked?.length) out.push(String(r.item_id || r.id).toLowerCase());
  }
  return out;
}

/* ── the owner asked in words (D-IDA-WRITE-NEVER-STARTED, 7 Dec 2026) ──────────────────────── */
//
// Brandon in Ask IDA, 7 Dec 2026: "I need the actual written articles here. You write the first draft, then give me the
// 5-10 questions". IDA's write on his two Take rows was held by unpickedTakes (December's Take topics were offered on
// 20 Nov and never picked), so nothing started and nobody was told. A write the owner ASKED FOR IN WORDS is his go:
// each held Take row takes the offered topic that matches the row's own words (its topic and keyword), else the next
// one not used yet, and is written. Social rows are never touched here (the pick's Take-day sync is not run).

const STOP = new Set('the and for with from that this what why how are was were can its into about than they them their your you our not but has have had will would should one just'.split(' '));
const words = (v) => String(v || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * The offered topic a Take row means: the option sharing the most words with the row's topic and keyword (a tie goes
 * to the one the row names first, then the offer's order); with no shared word, the first option not used yet.
 * @returns {number} the option's index, or -1 when every option is used. PURE.
 */
export function matchOption(row, options, used = new Set()) {
  const text = words(`${row?.topic || ''} ${row?.keyword || ''}`);
  const at = (w) => { const i = text.indexOf(w); return i < 0 ? Infinity : i; };
  let best = -1; let bestScore = 0; let bestAt = Infinity;
  (options || []).forEach((o, i) => {
    if (used.has(i)) return;
    const shared = [...new Set(words(`${o.title} ${o.keyword}`))].filter((w) => text.includes(w));
    const first = Math.min(...shared.map(at));
    if (shared.length > bestScore || (shared.length === bestScore && shared.length > 0 && first < bestAt)) { best = i; bestScore = shared.length; bestAt = first; }
  });
  if (best >= 0) return best;
  return (options || []).findIndex((_, i) => !used.has(i));
}

/** A Take row's brief with the topic it was matched to first (within 4,000). PURE. */
export function briefWithMatch(brief, option) {
  const lead = [`This Take's topic (one of ARION's offered Take topics; the owner asked for it to be written in Ask IDA): ${option.title}.`, option.angle].filter(Boolean).join(' ');
  const rest = String(brief || '').trim();
  return [lead, rest].filter(Boolean).join('\n\n').slice(0, BRIEF_MAX);
}

/**
 * The owner asked for these held Take rows to be written: each gets its offered topic (see matchOption) and can be
 * written. When every Take row of the month then carries an offered topic, the month counts as picked.
 * rows: the held rows as read (getItem). @returns {Promise<{ filled: string[], held: string[] }>} ids, lower case
 */
export async function takeTopicsForAskedWrite(pool, { tenantId, rows, deps = {} }) {
  const update = deps.updateItem || defaultUpdate;
  const list = deps.list || defaultList;
  const filled = []; const held = [];
  const byMonth = new Map();
  for (const r of rows || []) {
    if (!r) continue;
    const month = r.plan_month;
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(r);
  }
  for (const [month, monthRows] of byMonth) {
    const offer = await (deps.read || readTakeTopics)(pool, { tenantId, month });
    const ids = monthRows.map((r) => String(r.item_id || r.id).toLowerCase());
    if (!offer?.options?.length) { held.push(...ids); continue; }
    const items = await list(pool, { tenantId, month, roleKey: 'arion.blog' });
    const takes = items.filter((i) => isTakeRow(i));
    const titleIndex = (topic) => offer.options.findIndex((o) => o.title.toLowerCase() === String(topic || '').trim().toLowerCase());
    // An offered topic another Take row of the month already carries is not used twice.
    const used = new Set(takes.filter((i) => !ids.includes(String(i.item_id || i.id).toLowerCase())).map((i) => titleIndex(i.topic)).filter((n) => n >= 0));
    const sorted = [...monthRows].sort((a, b) => Date.parse(a.planned_at || 0) - Date.parse(b.planned_at || 0));
    for (const r of sorted) {
      const id = String(r.item_id || r.id).toLowerCase();
      const n = titleIndex(r.topic) >= 0 && !used.has(titleIndex(r.topic)) ? titleIndex(r.topic) : matchOption(r, offer.options, used);
      if (n < 0) { held.push(id); continue; }
      const o = offer.options[n];
      const moved = await update(pool, { tenantId, itemId: id, expectedStatus: 'proposed', fields: { topic: o.title, keyword: o.keyword, brief: briefWithMatch(r.brief, o), owner_input: true } });
      if (!moved) { held.push(id); continue; }
      used.add(n);
      filled.push(id);
    }
    // Every Take row of the month now has an offered topic: the month is picked (the Take topics card says so).
    const after = await list(pool, { tenantId, month, roleKey: 'arion.blog' });
    const topics = after.filter((i) => isTakeRow(i)).map((i) => titleIndex(i.topic));
    if (filled.length && topics.length && topics.every((n) => n >= 0)) {
      await (deps.savePicked || savePicked)(pool, { tenantId, month, picked: [...new Set(topics)] });
    }
  }
  return { filled, held };
}

export default { TAKE_OFFER, TAKE_PICK, TAKE_WORDS, takeTopicsReady, readTakeTopics, cleanOptions, takeSlots, readPicks, extraTakeAt, briefWithAngle, offerTakeTopics, pickTakeTopics, unpickedTakes, matchOption, briefWithMatch, takeTopicsForAskedWrite };

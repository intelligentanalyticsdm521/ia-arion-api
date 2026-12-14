// lib/contentPlan/planner.js — "Plan next month" (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2).
//
// The model plans the month FROM THE ROLE'S PLAYBOOK (its post types, days,
// times, categories, cadence), its learnings and its memory (this role's
// drafts and, for the blog, the website's own posts inside the window). Code
// then checks every row before it is saved 'proposed':
//
//   - the date is inside the month and the moment is still ahead
//   - the moment is on the business's clock (profile time zone, else the
//     platform rule), stored as UTC
//   - when the playbook's settings name post_days, a row on another day is dropped
//   - a keyword already covered (memory, the website, another row) is dropped
//   - social channels are ones the scheduler knows; a blog's are ['website']
//
// Every dropped row is said, in plain words, in `dropped`. Nothing is
// written to the website or the scheduler here: a plan is a proposal.
//
// THE OWNER'S DIRECTION (D-IDA-PLAN-REQUEST-GOT-DRAFT-PICKER, 20 Nov 2026): a
// month planned from Ask IDA ("We need to plan my December posts ... shape the
// SEO & GEO series around videos on getida.ai ... infographic style social")
// carries the owner's own words as `direction` (and the Ask IDA project's
// instructions as `projectInstructions`). Both go to the model inside the
// playbook's rules (the playbook still decides the post types, days and
// cadence), and the direction is SAVED ON THE PLAN: every row's brief ends with
// it, so the writer drafts each piece with it and the Plan tab shows it.

import sql from 'mssql';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { loadLayers as defaultLoadLayers, ROLE_TYPES } from './layers.js';
import { businessLayerLines, coveredLine } from '../contentAgent/drafting.js';
import { keywordsCollide } from '../contentAgent/topicSelection.js';
import { localToUtc, localParts, whenWords } from '../businessTimeZone.js';
import { askForJson, PlanError } from './modelCall.js';
import { saveProposedPlan as defaultSave, listPlan as defaultList, addPlanItems as defaultAdd, saveMonthNotes as defaultSaveNotes } from './store.js';
import { dayKey, timeKey, CHANNELS } from './setupRead.js';
import { termName } from '../contentAgent/publisher.js';
import { contentTypeForFormat } from '../socialPlan/plan.js';
import { canvasVisualsOn } from '../socialPlan/visual.js';
import { takesOf, takeDayLines, missingTakePosts, isTakeDayPost } from './takeDays.js';
import { pickTemplate, contentTypeFor } from '../socialPlan/tldr.js';
import { DEFAULT_STYLE, styleOf, namesTldr } from '../socialPlan/infographic.js';
import { readStyle as defaultReadStyle } from '../socialPlan/styleStore.js';
import { planPlaybookFor, STANDARD_SET_NOTE } from './standardPlaybook.js';

export const MAX_ITEMS = 40;
/** The most of the owner's direction (and of a project's instructions) a plan carries. */
export const DIRECTION_MAX = 4000;
/** The line that starts the direction kept at the end of each row's brief. */
export const DIRECTION_LEAD = "The owner's direction for this month (Ask IDA):";
/** First in a row's brief: how its topic follows the owner's direction (the Portal reads it: agentKnowledge.directionFitOf). */
export const DIRECTION_FIT_LEAD = 'How it follows your direction:';
/** A row's brief, at most (the Plan tab's PATCH limit, routes/arion/contentPlan.js readPatch). */
const BRIEF_MAX = 4000;
export const MIN_LEAD_MS = 30 * 60 * 1000;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const PLAN_WORDS = Object.freeze({
  badRole: 'Choose Blog Posts or Social Media.',
  badMonth: 'Choose the month as YYYY-MM.',
  pastMonth: 'That month is over. Choose this month or a later one.',
  briefUnreadable: "I couldn't read your business details, so I didn't plan anything. Try again in a minute.",
  knowledgeUnreadable: "I couldn't read this role's playbook, so I didn't plan anything. Try again in a minute.",
  noPlaybook: "ARION isn't set up for this role yet: it has no Playbook, your way of working that the plan follows. Nothing was planned. Set it up on this role's page (How it learns your business: Answer a few questions), then plan again.",
  nothing: "ARION couldn't make a plan for that month from your playbook. Check its schedule and try again.",
  dropped: {
    notInMonth: (d) => `A post dated ${d} was left out: it is not in that month.`,
    past: (d) => `A post on ${d} was left out: that moment has already passed.`,
    wrongDay: (d) => `A post on ${d} was left out: how this role works doesn't post on that day.`,
    notConnected: (d, list) => `A post on ${d} was left out: it only goes to ${list}, which isn't connected yet (Social Studio > Connect).`,
    covered: (k) => `A post about "${k}" was left out: it was already covered.`,
    twice: (k) => `A second post about "${k}" was left out.`,
    incomplete: 'A post with no topic or keyword was left out.',
  },
});

const CHANNEL_NAMES = Object.freeze({ facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X' });

/** The social accounts this business has connected (active), or null when they can't be read. */
export async function connectedChannels(pool, tenantId) {
  try {
    const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId)
      .query(`SELECT DISTINCT LOWER(platform) AS p FROM core.tenant_social_connection WHERE tenant_id = @t AND status = 'active'`);
    return (r.recordset || []).map((x) => (x.p === 'twitter' ? 'x' : x.p)).filter((c) => CHANNELS.includes(c));
  } catch (err) {
    console.warn(`[content-plan] connected accounts unreadable for ${tenantId}: ${err.message}`);
    return null;
  }
}

/** The month after `now` on the business's clock ('YYYY-MM'). PURE. */
export function nextMonth(tz, now = new Date()) {
  const { month } = localParts(now, tz);
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

const slugify = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 190);
const clip = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

/**
 * A topic is the title the owner reads (Ask IDA's waiting list, the plan). The planner's notes to itself never stay in
 * it (8 Dec 2026, IA's December plan: "Decision fatigue research (placeholder pick pending Brandon's final choice)",
 * "Quantum Computing series installment (continuing from June 26, 2026 original)"): a bracketed note of that kind is
 * moved out of the title (the caller keeps it in the brief). Returns { topic, note }. PURE.
 */
const PLANNER_NOTE_RE = /\s*[([](?=[^)\]]*\b(?:placeholder|pending|tbd|to be (?:decided|confirmed)|final (?:choice|pick)|continu(?:ing|es|ed) from|original|follow[- ]?up to|part \d+ of|owner'?s? (?:choice|pick)|decide later)\b)[^)\]]*[)\]]/gi;
export function publicTopic(topic) {
  const t = String(topic || '');
  const notes = [];
  const clean = t.replace(PLANNER_NOTE_RE, (m) => { notes.push(m.trim().replace(/^[([]|[)\]]$/g, '')); return ''; }).replace(/\s{2,}/g, ' ').trim();
  return { topic: clean || t.trim(), note: notes.length ? notes.join('; ') : null };
}
const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Was this keyword already covered? Memory keywords, or a covered title holding the whole phrase. PURE. */
export function alreadyCovered(keyword, covered) {
  const k = norm(keyword);
  if (!k) return false;
  return (covered || []).some((c) => (c.keyword && keywordsCollide(c.keyword, keyword))
    || (c.title && ` ${norm(c.title)} `.includes(` ${k} `)));
}

/**
 * Check the model's rows. PURE.
 * @returns {{ items: object[], dropped: string[] }}
 */
export function checkPlan(rawItems, { roleKey, month, timeZone, settings = {}, covered = [], now = Date.now(), connected = null, reels = false, style = DEFAULT_STYLE }) {
  const items = [];
  const dropped = [];
  const contentType = ROLE_TYPES[roleKey][0];
  const days = (Array.isArray(settings.post_days) ? settings.post_days : []).map(dayKey).filter(Boolean);
  const defaultTime = (Array.isArray(settings.post_times) && timeKey(settings.post_times[0]))
    || timeKey(settings.post_time) || timeKey(settings.run_time) || '10:00';
  const defaultChannels = (Array.isArray(settings.channels) ? settings.channels : []).map((c) => String(c).toLowerCase()).filter((c) => CHANNELS.includes(c));
  const seen = [];

  for (const raw of (Array.isArray(rawItems) ? rawItems : []).slice(0, MAX_ITEMS * 2)) {
    const named = publicTopic(clip(raw?.topic, 300));
    const topic = named.topic || null;
    const keyword = clip(raw?.keyword, 200);
    if (!topic || !keyword) { dropped.push(PLAN_WORDS.dropped.incomplete); continue; }
    const date = String(raw?.date || '').trim();
    if (!date.startsWith(`${month}-`)) { dropped.push(PLAN_WORDS.dropped.notInMonth(date || 'with no date')); continue; }
    const time = timeKey(raw?.time) || defaultTime;
    const at = localToUtc(timeZone, date, time);
    if (!at) { dropped.push(PLAN_WORDS.dropped.notInMonth(date)); continue; }
    if (Date.parse(at) < now + MIN_LEAD_MS) { dropped.push(PLAN_WORDS.dropped.past(date)); continue; }
    if (days.length && !days.includes(localParts(at, timeZone).weekday)) { dropped.push(PLAN_WORDS.dropped.wrongDay(date)); continue; }
    if (alreadyCovered(keyword, covered)) { dropped.push(PLAN_WORDS.dropped.covered(keyword)); continue; }
    if (seen.some((k) => keywordsCollide(k, keyword))) { dropped.push(PLAN_WORDS.dropped.twice(keyword)); continue; }
    seen.push(keyword);

    // A social row's own format (IDA runs your social media, question 6: reels), only with the reels switch;
    // without it every social row is a post, as before.
    let rowType = reels && contentType !== 'blog_post' ? contentTypeForFormat(raw?.format) : contentType;
    // The infographic template this row gets (SCOPE_TLDR_SOCIAL_TEMPLATES): picked by code from the row's own words, only
    // for a business with Canvas Studio visuals on (the reels switch). A carousel template makes the row a carousel, a
    // how-to a reel; the writer picks the same template again from the same row.
    // The business's post style (7 Dec 2026): with "infographic" (the default) every social row is ONE post (a picture or
    // a real chart with one or two sentences: never a carousel, a slide deck or a multi-screen reel), unless the row
    // itself names a TLDR template; with "tldr" the 20 Nov rule below picks.
    const infographic = reels && contentType !== 'blog_post' && style !== 'tldr' && !namesTldr({ label: raw?.label, brief: raw?.brief });
    if (infographic) rowType = 'social_post';
    else if (reels && contentType !== 'blog_post') {
      const tpl = pickTemplate({ label: raw?.label, topic, keyword, brief: raw?.brief, contentType: rowType, takeDay: isTakeDayPost({ label: raw?.label }) });
      if (tpl) rowType = contentTypeFor(tpl, rowType);
    }
    const item = {
      planned_at: at, content_type: rowType,
      label: clip(raw?.label, 120), topic, keyword, brief: clip([raw?.brief, named.note ? `Planner note (kept out of the title): ${named.note}.` : null].filter((x) => typeof x === 'string' && x.trim()).join('\n'), 4000),
      owner_input: raw?.owner_input === true,
    };
    // How this topic follows the owner's direction for the month (D-IDA-CONTENT-PLAN-NOT-IN-CHAT): first in the
    // brief, so the chat and the Plan tab show it on the row and the writer reads it.
    const fit = clip(raw?.direction_fit, 400);
    if (fit) item.brief = clip(`${DIRECTION_FIT_LEAD} ${fit}${item.brief ? `\n\n${item.brief}` : ''}`, 4000);
    if (contentType === 'blog_post') {
      const w = raw?.website && typeof raw.website === 'object' ? raw.website : {};
      const cats = (Array.isArray(w.categories) ? w.categories : [w.category]).map((c) => clip(termName(c), 100)).filter(Boolean).slice(0, 5);
      item.channels = ['website'];
      item.website = {
        category: cats[0] || null,
        ...(cats.length > 1 ? { categories: cats } : {}),
        tags: (Array.isArray(w.tags) ? w.tags : []).map((t) => clip(termName(t), 60)).filter(Boolean).slice(0, 12),
        author: clip(w.author, 120),
        slug: slugify(w.slug || '') || null,
      };
    } else {
      const ch = (Array.isArray(raw?.channels) ? raw.channels : []).map((c) => String(c || '').trim().toLowerCase()).map((c) => (c === 'twitter' ? 'x' : c)).filter((c) => CHANNELS.includes(c));
      const wanted = ch.length ? [...new Set(ch)] : defaultChannels;
      // Only accounts the business has connected: a post planned for LinkedIn
      // before LinkedIn is connected could never go out (26 Oct 2026, IA's
      // first social plan put most posts on LinkedIn only). connected = null:
      // the list could not be read, so nothing is filtered.
      const live = Array.isArray(connected) ? wanted.filter((c) => connected.includes(c)) : wanted;
      if (Array.isArray(connected) && wanted.length && !live.length) {
        dropped.push(PLAN_WORDS.dropped.notConnected(date, wanted.map((c) => CHANNEL_NAMES[c] || c).join(' and ')));
        continue;
      }
      item.channels = live;
      item.website = null;
    }
    items.push(item);
    if (items.length >= MAX_ITEMS) break;
  }
  items.sort((a, b) => Date.parse(a.planned_at) - Date.parse(b.planned_at));
  return { items, dropped };
}

export function planSystemPrefix({ roleKey, layers, reels = false, style = DEFAULT_STYLE }) {
  const blog = roleKey === 'arion.blog';
  return [
    `You plan one month of ${blog ? 'blog posts for the website' : 'social media posts'} of one small business, the way its owner works.`,
    'The owner\'s playbook below says how this job is done here: its post types, how many, which days and times,',
    'categories and tags, and anything else. Follow it exactly. Never add a way of working of your own.',
    'Use what has been learned from results. Never repeat a topic that is already covered.',
    'When the owner gives a DIRECTION for this month, it is the FIRST rule for choosing topics: every topic and series this month is built from it',
    '(its themes, series, links, formats and style). Never fill a slot with a usual topic that ignores it: when the playbook has a slot type (a platform',
    'post, a How-To, a co-authored series), choose that slot\'s topic FROM the direction. The playbook still decides the post types, days, cadence,',
    'process and voice; where the direction asks for something the playbook does not have, say so in notes instead of inventing a way of working.',
    'Never write words for the owner: a piece that needs their own words, opinions or stories stays owner_input true.',
    ...businessLayerLines(layers),
    '',
    'OUTPUT CONTRACT: return a single JSON object and nothing else, no markdown fences:',
    '{',
    '  "items": [{',
    '    "date": "YYYY-MM-DD" (inside the month asked for, on the business\'s own clock),',
    '    "time": "HH:MM" 24-hour on the business\'s own clock,',
    '    "label": string (the playbook\'s own name for this type of post),',
    '    "topic": string (what the post is about, one line: the title the owner reads; never a note to yourself or the owner in it, such as "placeholder", "pending your choice" or "continuing from ...": put those in brief),',
    '    "keyword": string (the main search phrase it is written for),',
    '    "brief": string (what this piece must do, in the playbook\'s terms),',
    '    "direction_fit": string (only when the owner gave a direction: one short sentence saying how this topic follows it),',
    '    "owner_input": boolean (true when the playbook says this kind of piece needs the owner\'s own answers,',
    '       stories or opinions before it is final, or when it speaks in the owner\'s first person or quotes the owner;',
    '       the agent then asks the owner questions first and never writes their words for them),',
    ...(blog
      ? ['    "website": { "category": string (the NAME only, no id number), "tags": [string] (names only, no id numbers), "author": string or null, "slug": string or null }']
      : ['    "channels": [any of "facebook", "instagram", "linkedin"]',
        // The business's post style (7 Dec 2026): infographic = every row is ONE post; the TLDR set keeps its formats.
        ...(reels && style !== 'tldr' ? ['    "format": "post" (always: every social post here is ONE infographic, a background picture or a real chart with one or two short sentences; so each topic is ONE idea that fits one sentence or two, never a list, a carousel, a slide deck or a multi-step how-to)'] : []),
        ...(reels && style === 'tldr' ? ['    "format": "reel" | "post" | "carousel" (the Series in the playbook say which; a reel is a short silent video Canvas Studio makes from the words)'] : [])]),
    '  }],',
    '  "notes": [string] (plain sentences for the owner: anything about the plan they should know)',
    '}',
  ].join('\n');
}

/** The direction text, trimmed and clipped, or null. PURE. */
export function directionOf(v) {
  const t = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  return t ? t.slice(0, DIRECTION_MAX) : null;
}

/** A row's brief with the owner's direction kept at its end (the plan's copy of it). PURE. */
export function briefWithDirection(brief, direction) {
  const d = directionOf(direction);
  const b = typeof brief === 'string' ? brief.trim() : '';
  if (!d) return b || null;
  // A row's brief stays within what the Plan tab may save back (PATCH: 4,000 characters).
  const room = Math.max(0, BRIEF_MAX - b.length - DIRECTION_LEAD.length - 3);
  if (room < 200) return b || null;
  return [b, `${DIRECTION_LEAD} ${d.slice(0, room)}`].filter(Boolean).join('\n\n');
}

export function planUserTurn({ month, timeZone, now, settings, covered, planned, takes = [], direction = null, projectInstructions = null }) {
  const lines = [
    `PLAN THIS MONTH: ${month}`,
    `THE BUSINESS'S TIME ZONE: ${timeZone}`,
    `TODAY: ${localParts(now, timeZone).date} (plan nothing before tomorrow)`,
    `THE PLAYBOOK'S SETTINGS: ${JSON.stringify(settings || {})}`,
    '',
  ];
  if (covered.length) {
    lines.push('ALREADY COVERED (never plan these topics again inside the playbook\'s window):');
    for (const c of covered.slice(0, 150)) lines.push(`- ${coveredLine(c)}`);
    lines.push('');
  }
  if (planned.length) {
    lines.push('ALREADY PLANNED AND APPROVED THIS MONTH (keep them; plan around them, do not repeat them):');
    for (const p of planned) lines.push(`- ${p.when} - ${p.label || p.content_type} - "${p.topic}" - keyword "${p.keyword}"`);
    lines.push('');
  }
  lines.push(...takeDayLines(takes));
  const project = directionOf(projectInstructions);
  if (project) {
    lines.push("THE OWNER'S PROJECT INSTRUCTIONS FOR THIS CONTENT (follow them inside the playbook):", project, '');
  }
  const d = directionOf(direction);
  if (d) {
    lines.push("THE OWNER'S DIRECTION FOR THIS MONTH (their own words; the FIRST rule for every topic: build each topic and series from it, and say how in direction_fit):", d, '');
  }
  lines.push('Plan the month now. Return only the JSON object.');
  return lines.join('\n');
}

/**
 * The blog plan was made after the Social plan: add the Take-day posts the Social plan lacks, as
 * 'proposed' rows (nothing already planned, approved or written is touched). No Social plan yet:
 * nothing to add, Social reads the blog plan when it plans. Returns { added, notes }.
 */
export async function addTakePostsToSocial({ pool, tenantId, month, takes, tz, brief, now = new Date(), deps = {} }) {
  const none = { added: 0, notes: [] };
  if (!takes.length) return none;
  const list = deps.list || defaultList;
  const social = await list(pool, { tenantId, month, roleKey: 'arion.social' });
  if (!social.length) return none;
  const loadLayers = deps.loadLayers || defaultLoadLayers;
  const layers = await loadLayers({ pool, tenantId, roleKey: 'arion.social', brief });
  // The Social plan exists, so it was planned from a Playbook: the owner's own, else the standard set (D-ARION-PLAN-STANDARD-SET-1210).
  const book = await planPlaybookFor({ tenantId, roleKey: 'arion.social', layers, deps });
  if (!book) return none;
  const connected = await (deps.connectedChannels || connectedChannels)(pool, tenantId);
  const { items, dropped } = missingTakePosts({
    takes, socialItems: social, tz, settings: book.playbookSettings || {}, connected, now: now.getTime(), channelsList: CHANNELS,
  });
  const add = deps.add || defaultAdd;
  if (items.length) await add(pool, { tenantId, roleKey: 'arion.social', month, items });
  const notes = [...dropped];
  if (items.length) notes.unshift(`Added ${items.length} ${items.length === 1 ? 'post' : 'posts'} to your Social plan for ${month}: one on the day each Take is published, promoting it. They wait there like the rest of the plan.`);
  return { added: items.length, notes };
}

/**
 * Plan a month for one role and save it 'proposed'.
 * @returns {Promise<{ month, roleKey, timeZone, items, dropped, notes }>}
 * @throws {PlanError}
 */
export async function proposePlan({ pool, tenantId, userId = null, roleKey, month = null, direction = null, projectInstructions = null, now = new Date(), deps = {} }) {
  if (!ROLE_TYPES[roleKey]) throw new PlanError(PLAN_WORDS.badRole, 'bad_role', 400);
  const briefFor = deps.briefFor || seamBriefFor;
  const loadLayers = deps.loadLayers || defaultLoadLayers;
  const ask = deps.askForJson || askForJson;
  const save = deps.save || defaultSave;
  const list = deps.list || defaultList;

  const read = await briefFor(tenantId);
  if (!read || read.ok !== true || !read.brief) throw new PlanError(PLAN_WORDS.briefUnreadable, 'brief_unreadable', 503);
  const loaded = await loadLayers({ pool, tenantId, roleKey, brief: read.brief });
  if (!loaded.knowledge?.ok) throw new PlanError(PLAN_WORDS.knowledgeUnreadable, 'knowledge_unreadable', 503);
  // D-ARION-PLAN-STANDARD-SET-1210: the owner's own Playbook, else the standard set the role runs on (the banner's
  // "Playbook: Version 1, the standard set"); refused only when there is neither.
  const book = await planPlaybookFor({ tenantId, roleKey, layers: loaded, deps });
  if (!book) throw new PlanError(PLAN_WORDS.noPlaybook, 'no_playbook', 409);
  const layers = book.standard
    ? { ...loaded, knowledge: { ...loaded.knowledge, playbookMd: book.playbookMd, playbookSettings: book.playbookSettings } }
    : loaded;

  const tz = layers.timeZone;
  const target = month ? String(month).trim() : nextMonth(tz, now);
  if (!MONTH.test(target)) throw new PlanError(PLAN_WORDS.badMonth, 'bad_month', 400);
  if (target < localParts(now, tz).month) throw new PlanError(PLAN_WORDS.pastMonth, 'past_month', 400);

  // Rows already approved (or written) this month stay, and are not planned twice.
  const existing = (await list(pool, { tenantId, month: target, roleKey })).filter((i) => i.status !== 'proposed');
  const planned = existing.map((i) => ({ ...i, when: whenWords(i.planned_at, tz) }));
  const covered = [
    ...layers.covered,
    ...existing.map((i) => ({ date: i.planned_at, title: i.topic, keyword: i.keyword, type: i.label || i.content_type })),
  ];
  const settings = layers.knowledge.playbookSettings || {};

  const social = ROLE_TYPES[roleKey][0] !== 'blog_post';
  // Reels in the plan only with SOCIAL_CANVAS_VISUALS on (Canvas Studio makes them by code).
  const reels = social && (deps.reels ?? canvasVisualsOn(deps.env || process.env, tenantId));
  // The business's post style: its plan's own words, then its saved setting, then infographic (7 Dec 2026).
  const style = social ? styleOf({ setting: await (deps.readStyle || defaultReadStyle)(pool, tenantId), playbookMd: layers.knowledge.playbookMd || '' }) : DEFAULT_STYLE;
  const connected = social ? await (deps.connectedChannels || connectedChannels)(pool, tenantId) : null;
  const accountsLine = Array.isArray(connected)
    ? `

CONNECTED SOCIAL ACCOUNTS (plan posts ONLY for these, each at its own posting time from how this role works): ${connected.length ? connected.map((c) => CHANNEL_NAMES[c]).join(', ') : 'none'}. Not connected yet: ${CHANNELS.filter((c) => !connected.includes(c)).map((c) => CHANNEL_NAMES[c]).join(', ') || 'none'}.`
    : '';

  // A Take's publish day gets a Social post promoting it (Social Playbook v4): read the blog plan's Take rows.
  let takes = [];
  let takesUnread = false;
  if (social) {
    try { takes = takesOf(await list(pool, { tenantId, month: target, roleKey: 'arion.blog' }), tz); } catch { takesUnread = true; }
  }

  const { json } = await ask({
    pool, tenantId, userId, roleKey, purpose: 'content_plan_propose',
    systemPrefix: planSystemPrefix({ roleKey, layers, reels, style }),
    userTurn: planUserTurn({ month: target, timeZone: tz, now, settings, covered, planned, takes, direction, projectInstructions }) + accountsLine,
    maxTokens: 12000,
  });

  const { items, dropped } = checkPlan(json.items, { roleKey, month: target, timeZone: tz, settings, covered, now: now.getTime(), connected, reels, style });
  // Code keeps the rule even when the model missed a Take day: add the post it left out.
  if (takes.length) {
    const add = missingTakePosts({ takes, socialItems: [...existing, ...items], tz, settings, connected, now: now.getTime(), channelsList: CHANNELS });
    items.push(...add.items);
    dropped.push(...add.dropped);
    items.sort((a, b) => Date.parse(a.planned_at) - Date.parse(b.planned_at));
  }
  if (!items.length) throw new PlanError(PLAN_WORDS.nothing, 'empty_plan', 422);
  // The owner's direction is saved on the plan: at the end of every row's brief (the writer reads it).
  const ownerDirection = directionOf(direction);
  if (ownerDirection) for (const it of items) it.brief = briefWithDirection(it.brief, ownerDirection);
  const saved = await save(pool, { tenantId, roleKey, month: target, items });
  const notes = (Array.isArray(json.notes) ? json.notes : []).map((n) => String(n || '').trim()).filter(Boolean).slice(0, 10);
  if (takesUnread) notes.push("The blog plan couldn't be read, so Take days were not checked. Plan again after it is made, or the posts are added when the blog plan is made.");
  if (!social) {
    const added = await addTakePostsToSocial({ pool, tenantId, month: target, takes: takesOf(saved, tz), tz, brief: read.brief, now, deps: { ...deps, list } }).catch((err) => {
      console.warn(`[content-plan] Take-day posts for ${tenantId} ${target} not added: ${err.message}`);
      return { notes: ["The Take-day posts could not be added to your Social plan just now. Plan Social again for this month and they are included."] };
    });
    notes.push(...added.notes);
  }
  if (book.standard) notes.unshift(STANDARD_SET_NOTE(book.version));
  if (ownerDirection) notes.unshift('Planned with your direction from Ask IDA; it is kept on each row of the plan.');
  if (layers.unread.includes('site_posts')) notes.push("Your website's posts couldn't be read, so the plan was checked against ARION's own posts only.");
  // D-ARION-PLAN-NOTES-HIDDEN: kept with the month, so the Plan tab shows them on every visit and for a plan made from Ask IDA.
  await (deps.saveNotes || defaultSaveNotes)(pool, { tenantId, roleKey, month: target, notes })
    .catch((err) => console.warn(`[content-plan] the plan notes for ${tenantId} ${roleKey} ${target} were not kept: ${err.message}`));
  return { month: target, roleKey, timeZone: tz, items: saved, dropped, notes };
}

export default { MAX_ITEMS, DIRECTION_MAX, DIRECTION_LEAD, PLAN_WORDS, nextMonth, alreadyCovered, checkPlan, planSystemPrefix, planUserTurn, proposePlan, directionOf, briefWithDirection };

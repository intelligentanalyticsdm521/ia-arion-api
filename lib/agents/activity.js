// lib/agents/activity.js — the ARION read model behind Settings -> ARION ->
// Agents.
//
// The third copy of a shape that already exists twice — oliver-api
// lib/agents/activity.js and LUMEN src/lib/agentActivity/spark.js — and copied
// on purpose, because the point of that shape is that the PORTAL learns one
// vocabulary and each product's normaliser lives next to its own tables. A new
// agent gets a surface by adding a normaliser here, not by teaching the Portal a
// fourth set of status words.
//
// The rules are the other two files' rules, restated so this file can be read
// alone:
//
//   AG-1  A client NEVER sees cost_usd. It is IA's provider cost basis and
//         putting it on a customer's screen publishes the margin. The client
//         gets `cost_note`, in words. The founder's dollars live on the founder
//         rollup in LUMEN, where the whole page is founder-only.
//   AG-2  Four statuses — proposed | approved | declined | stopped — plus a
//         per-agent plain-words label written by whoever knows what the agent
//         actually did. There is deliberately no `sent`: for this agent an
//         approval creates a SCHEDULED WordPress post and publishing is a
//         separate, explicit second step, so "sent" would be a lie.
//   F1    A source whose table is missing lands in meta.degraded. Never a 500,
//         never a silently empty list.
//
// ESCALATED UNITS ARE KEPT VISIBLY APART. The route's queue endpoint already
// returns them in their own collection (AC2); this read model marks them with
// their own status_label and `can_decide: false`, so a page that renders the
// merged list still cannot present a withheld draft as ready to approve.

import sql from 'mssql';
import { JOB, EMPLOYEE_KEY, HELD_WORDS, jobForContentType, briefValue } from '../jobChecks.js';
import { roleKeyOf } from '../team/roles.js';
import { heldWordsFromFlags } from '../contentAgent/decisions.js';
import { planSchemaReady } from '../contentPlan/store.js';
import { imagePath, videoPath, slidePath, extraPath } from '../contentPlan/imageLink.js';
import { reelColumns, parseReel } from '../socialPlan/reelStore.js';
import { columnReady, tryingNewWords } from '../voice/voicePicks.js';
import { timeZoneFor, profileOf } from '../contentPlan/layers.js';
import { knowledgeFor as defaultKnowledgeFor } from '../team/knowledge.js';
import { draftPreviewReady, parseCaptions, articleHtmlOf } from '../contentAgent/chatDraft.js';
import { postTitleOf } from '../contentAgent/drafting.js';
import { whenWords } from '../businessTimeZone.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { recheckHeld, recheckPending, recheckQuality } from '../contentAgent/heldRecheck.js';
import { keywordNoteWords, qualityFlagWords, holdFlagsOf, MODE_REASONS, businessFactsOf, offersKeptWords, seasonNoteFor } from '../contentAgent/ownerNotes.js';

export const ENGINE = 'ARGUS AI';

// `attribution` stays in the shape (the Portal's types read a string) but is
// empty: the old "Created by <the platform's company> — <name> Agent" line
// named a company and said "Agent" on an owner's page, and the Portal blanks
// it anyway. Nothing here names a business.
export const ARION_AGENTS = Object.freeze({
  content: Object.freeze({
    key: 'content',
    label: 'Website content & social',
    product: 'arion',
    blurb: 'Picks what your website should be writing about, writes it in your own voice, and puts every draft in front of you before anything goes live.',
    attribution: '',
    drafts_with_ai: true,
  }),
});

/** AG-1 — the only cost words a customer ever reads. */
export const COST_NOTE = Object.freeze({
  AI: 'Written by ARGUS AI — included in your plan',
  FREE: 'No AI credits used',
});

/**
 * What a list says when one of its sources could not be read. An owner reads
 * these (History, Needs you): never a table name, never the exception, which
 * goes to the log instead.
 */
export const DEGRADED_WORDS = Object.freeze({
  missing: "This part isn't set up yet, so there is nothing to show from it.",
  unreadable: "I couldn't read this part just now. Try again in a minute.",
});

const iso = (v) => (v == null ? null : new Date(v).toISOString());
const parseJson = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/* arion.content_agent_output.review_status:
     pending | approved | edited | rejected | escalated                      */
const CONTENT_STATUS = Object.freeze({
  pending: { status: 'proposed', label: 'Waiting for you' },
  escalated: { status: 'proposed', label: 'Held back — read this one carefully' },
  approved: { status: 'approved', label: 'Approved — publishing is a separate step' },
  edited: { status: 'approved', label: 'You edited it — publishing is a separate step' },
  rejected: { status: 'declined', label: 'You said no' },
});

const CONTENT_KIND = Object.freeze({
  blog_post: 'A blog post',
  social_post: 'A social post',
  social_carousel: 'A social carousel',
  social_reel: 'A reel',
});

/* ── ARGUS → Agents: what each row says on the Needs-you card (ARGUS employees
   phase 1, CONTRACT_ARGUS_EMPLOYEES_PHASE1 §F.1). Every button calls this
   product's own route: one approval path per thing.                       */

const isSocialType = (t) => t === 'social_post' || t === 'social_carousel' || t === 'social_reel';
const approvedish = (st) => st === 'approved' || st === 'edited';
/** A real scheduled post id; a 'claim:' marker is a hand-off that has not come back. */
const handedOff = (row) => !!row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:');
/** An approved social post that did not reach the scheduler (failed, or a claim that never came back). */
const handoffStuck = (row) => !handedOff(row) && (!!row.handoff_error_plain || String(row.scheduled_social_post_id || '').startsWith('claim:'));

/* ── A draft from the month plan (migration 100, lib/contentPlan). It carries
   its planned moment, its type, its channels, its website settings and its
   featured image; it goes out on its date after the owner approves it, so an
   approved planned blog post is not waiting for a button: the timed
   publisher puts it on the website at planned_at. Only a failed timed
   publish (the moment passed and the plan row says why) asks again.        */
const parsed = (s, fallback) => { try { const v = JSON.parse(s); return v ?? fallback; } catch { return fallback; } };
const isPlanned = (row) => !!row.plan_item_id && !!row.plan_planned_at;
const planDue = (row) => isPlanned(row) && new Date(row.plan_planned_at).getTime() <= Date.now();
const planPublishFailed = (row) => planDue(row) && !!row.plan_error && !row.published_at;

/** row.plan, the shape the Portal's card reads. PURE (env for the image signature). */
export function planOf(row, timeZone = null, env = process.env) {
  if (!isPlanned(row)) return null;
  const website = parsed(row.plan_website_json, null);
  const cats = Array.isArray(website?.categories) ? website.categories : (website?.category ? [website.category] : []);
  const url = imagePath(row.output_id, !!row.featured_image_uri, env);
  return {
    // The plan row: "When it goes out" in the Needs you editor moves it (PATCH /arion/content-plan/:id).
    item_id: String(row.plan_item_id).toLowerCase(),
    planned_at: iso(row.plan_planned_at),
    label: row.plan_label || null,
    channels: parsed(row.plan_channels_json, []),
    website: website ? { category: cats[0] || null, tags: Array.isArray(website.tags) ? website.tags : [] } : null,
    featured_image: url ? { url, alt: row.featured_image_alt || '' } : null,
    time_zone: timeZone,
    when_words: whenWords(row.plan_planned_at, timeZone || undefined),
    error: row.plan_error || null,
  };
}

/** The approve route reads these body keys (routes/arion/contentAgent.js). */
const CONTENT_EDIT_FIELDS = Object.freeze({ title: 'title', body: 'body_markdown' });

/**
 * Why a PENDING draft waited, from the reason stored when it was saved (or
 * when an approval in advance failed). A row written before held_reason
 * existed falls back to its flags: quality failures say so; otherwise it was
 * the job's mode. Never "Send me first" for a draft that waited for another
 * reason.
 */
function pendingWords(row) {
  const reason = String(row.held_reason || '');
  if (reason === 'automatic_failed') return HELD_WORDS.automatic_failed;
  // The line says it failed its own check; what failed and what to do about it follows (agent output r4: the line alone named nothing).
  if (reason === 'quality') return qualityWords(row);
  if (reason === 'always_asks') return HELD_WORDS.always_asks;
  if (reason === 'send_me_first') return HELD_WORDS.send_me_first;
  if (reason === 'playbook_review') return HELD_WORDS.playbook_review;
  // A role set to Automatic that may not go out by itself (lib/team/agentGate.js).
  if (reason === 'agent_not_bought') return HELD_WORDS.agent_not_bought;
  if (reason === 'automatic_needs_business') return HELD_WORDS.automatic_needs_business;
  if (reason === 'plan_unconfirmed') return HELD_WORDS.plan_unconfirmed;
  // No reason stored (an older row): a failed check names itself in the flags; a keyword note alone is a note, not a hold.
  if (holdFlagsOf(parseJson(row.decision_rule_flags_json, [])).length) return qualityWords(row);
  return HELD_WORDS.send_me_first;
}

/** "This didn't pass my own quality check, so it waited for you." and then what it found. */
function qualityWords(row) {
  const found = qualityFlagWords(parseJson(row.decision_rule_flags_json, []));
  return found ? `${HELD_WORDS.quality} ${found}` : HELD_WORDS.quality;
}

/**
 * Is this draft HELD: stopped by a check it failed, so the owner reads what was found and fixes it (the Held filter, agent output
 * r4, 9 Dec 2026: "Held 0" sat beside a draft that said it failed its own quality check). True for a draft a rule escalated, one
 * that failed its own quality check or whose approval in advance did not go through, and an older one whose flags name a failed
 * check. NOT a draft that waits because the job asks first, the Playbook says so or the plan does not allow Automatic. PURE.
 */
export function contentHeld(row) {
  if (row.review_status === 'escalated') return true;
  if (row.review_status !== 'pending') return false;
  const reason = String(row.held_reason || '');
  if (reason === 'quality' || reason === 'automatic_failed') return true;
  if (reason && MODE_REASONS.includes(reason)) return false;
  return holdFlagsOf(parseJson(row.decision_rule_flags_json, [])).length > 0;
}

/** Why this draft is waiting, in one sentence (null when it is not waiting). */
export function contentHeldWords(row) {
  if (row.review_status === 'escalated') return heldWordsFromFlags(parseJson(row.decision_rule_flags_json, [])) || HELD_WORDS.held_subject;
  if (row.review_status === 'pending') return pendingWords(row);
  if (approvedish(row.review_status)) {
    if (row.content_type === 'blog_post' && !row.published_at && isPlanned(row)) {
      return planPublishFailed(row) ? row.plan_error : null;
    }
    if (row.content_type === 'blog_post' && !row.published_at) {
      return row.approved_in_advance ? HELD_WORDS.automatic_publish_failed : HELD_WORDS.not_published;
    }
    if (isSocialType(row.content_type) && handoffStuck(row)) {
      return row.approved_in_advance ? HELD_WORDS.automatic_handoff_failed : HELD_WORDS.handoff_failed;
    }
  }
  return null;
}

/** Is every flag on this held draft a wording rule (kind 'wording', written by the writer's own check)? PURE. */
function wordingOnlyHold(row) {
  const flags = parseJson(row.decision_rule_flags_json, []);
  return Array.isArray(flags) && flags.length > 0 && flags.every((f) => f && f.kind === 'wording' && String(f.rule || '').startsWith('guardrail:'));
}

/** The Needs-you buttons for one content draft (§F.1 table). */
export function contentDecide(row) {
  const id = String(row.output_id);
  const base = `/arion/content-agent/queue/${id}`;
  const social = isSocialType(row.content_type);
  const skip = { path: `${base}/reject`, reason: 'optional' };
  // A planned draft goes out at its planned moment: no time to pick.
  const planned = isPlanned(row) ? { when: 'planned', planned_at: iso(row.plan_planned_at) } : null;
  if (row.review_status === 'pending') {
    if (planned) {
      return { approve: { path: `${base}/approve`, label: social ? 'Approve and schedule' : 'Approve', edits: social ? ['body'] : ['title', 'body'], fields: CONTENT_EDIT_FIELDS, ...planned }, skip };
    }
    return social
      ? { approve: { path: `${base}/approve`, label: 'Approve and schedule', edits: ['body'], fields: CONTENT_EDIT_FIELDS, when: 'schedule' }, skip }
      : { approve: { path: `${base}/approve`, label: 'Approve', edits: ['title', 'body'], fields: CONTENT_EDIT_FIELDS }, skip };
  }
  if (row.review_status === 'escalated') {
    return {
      approve: {
        path: `${base}/approve`, label: 'Change the words, then approve',
        edits: social ? ['body'] : ['title', 'body'], fields: CONTENT_EDIT_FIELDS, edits_required: true,
        // Held for WORDING only (negative or never-say words): a social post may be approved as it is
        // once the owner has read it. A factual or safety hold never offers this (8 Dec 2026).
        ...(social && wordingOnlyHold(row) ? { approve_anyway: true } : {}),
        ...(planned || (social ? { when: 'schedule' } : {})),
      },
      skip,
    };
  }
  if (approvedish(row.review_status)) {
    if (row.content_type === 'blog_post' && !row.published_at && planned) {
      // Waiting for its date is not waiting for the owner; a failed timed publish is.
      return planPublishFailed(row) ? { publish: { path: `${base}/publish`, label: 'Try again now' } } : {};
    }
    if (row.content_type === 'blog_post' && !row.published_at) {
      return { publish: { path: `${base}/publish`, label: 'Put it on your website' } };
    }
    if (social && handoffStuck(row)) {
      return { approve: { path: `${base}/schedule`, label: 'Try again', edits: [] } };
    }
  }
  return {};
}

/** A row a person can act on from Needs you: it has at least one button. */
export function isWaiting(row) {
  return !!(row.decide && (row.decide.approve || row.decide.skip || row.decide.publish));
}

/* ── What a draft previews as (SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT_2026-10-27):
   a social post's caption per channel and the channels it goes to; a blog
   post's article HTML (the owner's edit in the post editor when there is one)
   and the address of its preview on the business's own website.            */

/** The social channels the scheduler posts to (a blog's channel is its website). */
const SOCIAL_CHANNELS = Object.freeze(['facebook', 'instagram', 'linkedin', 'x']);

/** A list of channel names, cleaned. PURE. */
export function channelList(list, allowed = SOCIAL_CHANNELS) {
  return [...new Set((Array.isArray(list) ? list : []).map((c) => String(c || '').trim().toLowerCase()).filter((c) => allowed.includes(c)))];
}


/**
 * The channels a draft goes to: the plan row's own, else the role's (its
 * playbook settings), else null (a social post then goes to every connected
 * account). A blog post goes to the website. PURE.
 */
export function draftChannels(row, roleChannels = null) {
  if (!isSocialType(row.content_type)) return ['website'];
  const planned = channelList(parsed(row.plan_channels_json, []));
  if (planned.length) return planned;
  const role = channelList(roleChannels);
  return role.length ? role : null;
}

/** The address the Portal asks for a blog draft's preview on the business's website. */
export const previewPathOf = (outputId) => `/arion/content-plan/output/${String(outputId).toLowerCase()}/preview`;

/** A draft's words as plain text (the article's HTML when the owner edited it, else its markdown), for the notes that read them. PURE. */
const plainOf = (row) => String(row.body_html && String(row.body_html).trim() ? row.body_html.replace(/<[^>]*>/g, ' ') : (row.body_markdown_final || row.body_markdown || ''));

/** The calendar month (1-12) of an instant on the business's clock. PURE. */
function monthOf(at, timeZone) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone: timeZone || undefined, month: 'numeric' }).format(d));
  } catch { return d.getUTCMonth() + 1; }
}

export function normaliseContentRow(row, { timeZone = null, businessName = null, roleChannels = null, brief = null, env = process.env } = {}) {
  const map = CONTENT_STATUS[row.review_status] || { status: 'proposed', label: row.review_status };
  const plan = planOf(row, timeZone);
  const plannedWaiting = !!plan && row.content_type === 'blog_post' && approvedish(row.review_status) && !row.published_at;
  const what = CONTENT_KIND[row.content_type] || 'A piece of content';
  const flags = parseJson(row.decision_rule_flags_json, []);
  const published = !!row.published_at;
  const facts = brief ? businessFactsOf(brief, briefValue) : null;
  return {
    agent: 'content',
    agent_label: ARION_AGENTS.content.label,
    product: 'arion',
    kind: 'proposal',
    id: String(row.output_id),
    summary: `${what}${row.primary_keyword ? ` about “${clip(row.primary_keyword, 50)}”` : ''}${row.title ? ` — ${clip(row.title, 70)}` : ''}`,
    detail: {
      subject: row.title || null,
      // The post's own title (the SEO title's " | Business" suffix is the
      // search title, not the post's; the post editor opened with it, 27 Oct).
      title: row.title ? (row.content_type === 'blog_post' ? postTitleOf(row.title) : row.title) : null,
      // The search description, so the post editor opens with it filled in.
      meta_description: row.meta_description || null,
      // What the draft previews as (migration 103). captions: a social post's
      // caption per channel, or null; body_html: a blog post's article.
      captions: isSocialType(row.content_type) ? parseCaptions(row.captions_json) : null,
      channels: draftChannels(row, roleChannels),
      body_html: row.content_type === 'blog_post' ? articleHtmlOf(row) : null,
      featured_image_url: imagePath(row.output_id, !!row.featured_image_uri, env),
      // A reel's MP4 and a carousel's slides (20 Nov 2026): the card plays and swipes them the way Social Hub > Drafts does.
      video_url: row.content_type === 'social_reel' && row.video_uri ? videoPath(row.output_id, true, env) : null,
      reel_screens: row.content_type === 'social_reel' ? (parseReel(row.reel_json)?.screens || []) : [],
      // An infographic draft's other files from the same render job (its reel, its story, a carousel's PDF).
      extras: extrasOf(row, env),
      slide_urls: row.content_type === 'social_carousel' && row.asset_uri ? slidePath(row.output_id, String(row.asset_uri).split(',').filter((x) => x.trim()).length, env) : [],
      business_name: businessName || null,
      preview_path: row.content_type === 'blog_post' ? previewPathOf(row.output_id) : null,
      // The EDITED version is what will publish, so it is what the card shows;
      // the agent's original stays available beside it for comparison.
      body: row.body_markdown_final || row.body_markdown || null,
      agent_original: row.body_markdown_final ? row.body_markdown : null,
      why: row.keyword_rationale || null,
      evidence: row.primary_keyword
        ? `Keyword “${row.primary_keyword}”${row.keyword_volume != null ? `, about ${row.keyword_volume} searches a month` : ''}${row.keyword_kd != null ? `, difficulty ${row.keyword_kd}` : ''}${row.keyword_intent ? `, ${row.keyword_intent} intent` : ''}.`
        : null,
      confidence_note: row.confidence_note || null,
      // IDA voice phase 2: a draft that tries a style, picture type or design outside the owner's top two says so.
      trying_new: tryingNewWords(row.voice_pick_json),
      grounded_on: flags,
      // What a check found that the owner should look at before approving, in
      // plain words (the keyword gap a kept draft carries, 26 Oct 2026).
      check_notes: (Array.isArray(flags) ? flags : [])
        .filter((f) => f && f.rule === 'keyword_placement' && typeof f.detail === 'string')
        .map((f) => keywordNoteWords(f.detail)),
      // The business facts the draft relies on, beside the preview, so the owner can check it (agent output r4: the offers, what
      // it sells, where it works, and which saved version of the details is current), and the allowed offers its words kept.
      business_facts: facts,
      offers_note: facts ? offersKeptWords(`${row.title || ''} ${plainOf(row)}`, facts.offers) : null,
      // A draft written for one season on a plan piece for another (Codex r10: a fall article on a December piece).
      season_note: plan ? seasonNoteFor(`${row.title || ''} ${plainOf(row)}`, monthOf(row.plan_planned_at, timeZone)) : null,
      // A carousel arrives as words with a render-by-hand flag until the picture
      // store exists. Saying so beats a silently missing image.
      needs_manual_render: row.content_type === 'social_carousel' && !row.asset_uri,
      url_slug: row.url_slug || null,
      published_at: iso(row.published_at),
      wordpress_post_id: row.wordpress_post_id == null ? null : Number(row.wordpress_post_id),
    },
    status: map.status,
    status_label: published ? 'Live on your website'
      : plannedWaiting ? `Approved. It goes on your website ${plan.when_words ? `on ${plan.when_words}` : 'on its planned date'}`
        : map.label,
    hold_note: row.review_status === 'escalated'
      ? 'This draft crossed one of the lines we hold back for a person to check, so it is not approvable from here.'
      : plannedWaiting
        ? (planPublishFailed(row) ? row.plan_error : null)
        : (row.review_status === 'approved' || row.review_status === 'edited') && !published
          ? 'Approved and waiting. Publishing it to your website is a separate button.'
          : null,
    proposed_at: iso(row.created_at),
    decided_at: iso(row.approved_at),
    cost_units: null,
    cost_note: COST_NOTE.AI,
    // AC2/AC8: only a genuinely pending unit is decidable here. An escalated one
    // is visible and refused, which is the whole point of escalating it.
    can_decide: row.review_status === 'pending',
    // The extra verb this agent has that the others do not.
    can_publish: (row.review_status === 'approved' || row.review_status === 'edited') && !published && (!plan || planPublishFailed(row)),
    // A draft from the month plan: its date, type, channels, website settings and picture.
    plan,
    attribution: ARION_AGENTS.content.attribution,
    links: row.published_at && row.url_slug
      ? [{ label: 'See it on your website', href: `/${String(row.url_slug).replace(/^\/+/, '')}` }]
      : [],
    job_key: roleKeyOf(row.job_key) || jobForContentType(row.content_type),
    employee_key: EMPLOYEE_KEY,
    brief_cited: parseJson(row.brief_cited_json, null),
    held_words: contentHeldWords(row),
    // Held by a check it failed (the Held filter); the same rows the "Change the words" button and the held notes speak of.
    held: contentHeld(row),
    decide: contentDecide(row),
    approved_in_advance: !!row.approved_in_advance,
  };
}

/* ── Google review replies (arion.gbp_reply_draft) ─────────────────────
   status: new | held | posting | posted | skipped | stood_down | failed. A
   'new' row is a review the intake took in that ARION's Reviews role has not
   answered yet: the activity list shows it as a note, "Waiting for ARION's
   Reviews role", with nothing to decide (Needs you, ?waiting=1, lists only
   rows with a button, so it is not there)                                 */

export const REVIEW_REPLY_AGENT = Object.freeze({
  key: 'review_replies',
  label: 'Google review replies',
  product: 'arion',
  attribution: ARION_AGENTS.content.attribution,
});

const REPLY_STATUS = Object.freeze({
  // A review the intake took in that ARION's Reviews role flow has not
  // answered yet (fix round 2, verdict M2): shown, never hidden, as a note
  // with nothing to decide (kind 'note', so no Needs you count holds it).
  new: { status: 'proposed', label: "Waiting for ARION's Reviews role" },
  held: { status: 'proposed', label: 'Waiting for you' },
  failed: { status: 'proposed', label: "Google didn't take it — waiting for you" },
  posting: { status: 'proposed', label: 'Posting on Google' },
  posted: { status: 'approved', label: 'Posted on Google' },
  skipped: { status: 'declined', label: 'You skipped it' },
  stood_down: { status: 'stopped', label: 'Someone already answered it on Google' },
});

/** A reply a person can decide: held, failed, or a post that never came back. */
const replyWaiting = (row) => row.status === 'held' || row.status === 'failed'
  || (row.status === 'posting' && Number(row.posting_stale) === 1);

/** Why a reply is waiting, in one sentence. */
function replyHeldWords(row) {
  if (row.status === 'failed') return HELD_WORDS.post_failed;
  if (row.status === 'posting') return HELD_WORDS.posting_unconfirmed;
  return row.held_words || HELD_WORDS.send_me_first;
}

export function replyDecide(row) {
  const id = String(row.draft_id);
  if (!replyWaiting(row)) return {};
  return {
    approve: {
      path: `/arion/review-replies/${id}/approve`,
      label: row.status === 'held' ? 'Post this reply' : 'Try again',
      edits: ['body'], fields: { body: 'body' },
    },
    skip: { path: `/arion/review-replies/${id}/skip`, reason: 'optional' },
  };
}

/** The sentence on a review still waiting for the Reviews role's flow. */
export const WAITING_FOR_ROLE_WORDS = "This review is waiting for ARION's Reviews role to write the reply. Nothing has been written or posted yet.";

export function normaliseReviewReplyRow(row) {
  const map = REPLY_STATUS[row.status] || { status: 'proposed', label: row.status };
  const stars = Number(row.star_rating);
  const who = row.reviewer_name ? ` from ${clip(row.reviewer_name, 40)}` : '';
  const waiting = replyWaiting(row);
  const taken = row.status === 'new';
  return {
    agent: REVIEW_REPLY_AGENT.key,
    agent_label: REVIEW_REPLY_AGENT.label,
    product: 'arion',
    kind: taken ? 'note' : 'proposal',
    id: String(row.draft_id),
    summary: taken
      ? `A ${Number.isFinite(stars) ? stars : '?'}-star review${who}, waiting for ARION's Reviews role`
      : `Reply to a ${Number.isFinite(stars) ? stars : '?'}-star review${who}`,
    detail: {
      subject: null,
      body: row.reply_final || row.reply_text || null,
      review: row.review_text || null,
      stars: Number.isFinite(stars) ? stars : null,
      reviewer: row.reviewer_name || null,
      post_error: row.post_error_plain || null,
      skip_reason: row.skip_reason || null,
    },
    status: map.status,
    status_label: map.label,
    hold_note: waiting ? replyHeldWords(row) : taken ? WAITING_FOR_ROLE_WORDS : null,
    proposed_at: iso(row.created_at),
    decided_at: iso(row.decided_at),
    decided_by: row.decided_by || null,
    cost_units: null,
    cost_note: COST_NOTE.AI,
    can_decide: waiting,
    attribution: REVIEW_REPLY_AGENT.attribution,
    links: [],
    job_key: JOB.REVIEWS,
    employee_key: EMPLOYEE_KEY,
    brief_cited: parseJson(row.brief_cited_json, null),
    held_words: waiting ? replyHeldWords(row) : null,
    // Held by a rule (a low star, a complaint, a refund), not by the job's mode or a failed post (agent output r4: the Held filter).
    held: row.status === 'held' && !!row.held_reason && !MODE_REASONS.includes(String(row.held_reason)),
    decide: replyDecide(row),
  };
}

export function sortActivity(rows) {
  return [...rows].sort((a, b) => {
    const ta = a.proposed_at ? Date.parse(a.proposed_at) : 0;
    const tb = b.proposed_at ? Date.parse(b.proposed_at) : 0;
    if (tb !== ta) return tb - ta;
    return String(a.id).localeCompare(String(b.id));
  });
}

/** Does this table exist here? A missing one degrades, never 500s. */
export async function tableExists(pool, fq) {
  const r = await pool.request()
    .input('n', sql.NVarChar(200), fq)
    .query("SELECT OBJECT_ID(@n, 'U') AS id");
  return r.recordset?.[0]?.id != null;
}

const CONTENT_COLS = `output_id, run_id, content_type, primary_keyword, keyword_volume,
  keyword_kd, keyword_intent, keyword_rationale, title, body_markdown,
  body_markdown_final, meta_description, url_slug, asset_uri,
  decision_rule_flags_json, confidence_note, review_status, review_note,
  approved_at, published_at, wordpress_post_id, created_at,
  job_key, brief_cited_json, approved_in_advance, scheduled_social_post_id, handoff_error_plain, held_reason`;

/** "Somebody can act on it": pending, escalated, approved-not-published, a failed hand-off. */
const CONTENT_WAITING_SQL = `(review_status IN ('pending','escalated')
   OR (review_status IN ('approved','edited') AND content_type = 'blog_post' AND published_at IS NULL)
   OR (review_status IN ('approved','edited') AND content_type IN ('social_post','social_carousel','social_reel')
       AND ((scheduled_social_post_id IS NULL AND handoff_error_plain IS NOT NULL)
            OR scheduled_social_post_id LIKE 'claim:%')))`;

/** The preview columns (migration 103). */
const PREVIEW_COLS = ', o.captions_json, o.body_html, o.wp_draft_post_id';

/** The plan columns, read only once migration 100 is on the database. */
const PLAN_COLS = `, o.plan_item_id, o.featured_image_uri, o.featured_image_alt,
  i.planned_at AS plan_planned_at, i.label AS plan_label, i.channels_json AS plan_channels_json,
  i.website_json AS plan_website_json, i.error AS plan_error`;

export async function fetchContent(pool, tenantId, { limit = 50, waiting = false, outputId = null, deps = {} } = {}) {
  const planned = await (deps.planSchemaReady || planSchemaReady)(pool);
  const preview = await (deps.draftPreviewReady || draftPreviewReady)(pool);
  const reel = await reelColumns(pool, planned ? 'o' : '').catch(() => '');
  // What the draft picked from the owner's ranking (ARION migration 187): the card's "Trying something new".
  const pick = (await columnReady(pool, 'arion.content_agent_output', 'voice_pick_json').catch(() => false)) ? `, ${planned ? 'o.' : ''}voice_pick_json` : '';
  const cols = planned
    ? CONTENT_COLS.split(',').map((c) => `o.${c.trim()}`).join(', ') + PLAN_COLS + (preview ? PREVIEW_COLS : '') + reel + pick
    : CONTENT_COLS + (preview ? PREVIEW_COLS.split('o.').join('') : '') + reel + pick;
  // One draft by id (the owner's edit answers with the row it changed).
  const one = outputId ? ` AND ${planned ? 'o.' : ''}output_id = @outputId` : '';
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('limit', sql.Int, limit)
    .input('outputId', sql.UniqueIdentifier, outputId || null)
    .query(planned
      ? `SELECT TOP (@limit) ${cols}
              FROM arion.content_agent_output o
              LEFT JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id
             WHERE o.tenant_id = @tenantId${one}${waiting ? ` AND ${CONTENT_WAITING_SQL.replace(/\b(review_status|content_type|published_at|scheduled_social_post_id|handoff_error_plain)\b/g, 'o.$1')}` : ''}
             ORDER BY o.created_at DESC`
      : `SELECT TOP (@limit) ${cols}
              FROM arion.content_agent_output
             WHERE tenant_id = @tenantId${one}${waiting ? ` AND ${CONTENT_WAITING_SQL}` : ''}
             ORDER BY created_at DESC`);
  const rows = r.recordset || [];
  // The business's details, read once when there is a draft: its clock (for a
  // planned draft) and its name (the previews show it as the poster).
  let timeZone = null;
  let businessName = null;
  let briefForHeld = null;
  if (rows.length) {
    const read = await (deps.briefFor || seamBriefFor)(tenantId).catch(() => null);
    const brief = read?.ok ? read.brief : null;
    briefForHeld = brief;
    try { businessName = brief ? profileOf(brief).businessName || null : null; } catch { businessName = null; }
    if (rows.some((x) => x.plan_item_id)) {
      timeZone = await (deps.timeZoneFor || timeZoneFor)(pool, tenantId, brief).catch(() => null);
    }
  }
  // The Social Media role's own channels, read once, only for a social draft
  // with no plan row of its own.
  let roleChannels = null;
  if (rows.some((x) => isSocialType(x.content_type) && !channelList(parsed(x.plan_channels_json, [])).length)) {
    try {
      const k = await (deps.knowledgeFor || defaultKnowledgeFor)(tenantId, 'arion.social');
      roleChannels = k?.ok ? (k.knowledge?.playbook_settings?.channels || null) : null;
    } catch { roleChannels = null; }
  }
  // A held draft is checked again against the words it has now: a hold the owner has fixed (or that the
  // rules no longer make) clears, one that still fails names the sentence (lib/contentAgent/heldRecheck.js).
  if (briefForHeld) {
    for (const row of rows.filter((x) => x.review_status === 'escalated').slice(0, 20)) {
      const r = await (deps.recheckHeld || recheckHeld)(pool, { tenantId, row, brief: briefForHeld });
      if (r?.changed) {
        row.decision_rule_flags_json = JSON.stringify(r.flags || []);
        if (r.cleared) { row.review_status = 'pending'; row.held_reason = 'send_me_first'; }
      }
    }
  }
  // A draft held by its own quality check is checked again on the words it has now (agent output r4: Edit saved the owner's
  // longer words and the hold stayed): it clears when nothing trips and names what still fails when something does.
  for (const row of rows.filter((x) => x.review_status === 'pending' && x.held_reason === 'quality').slice(0, 20)) {
    const r = await (deps.recheckQuality || recheckQuality)(pool, { tenantId, row });
    if (r?.changed) {
      row.decision_rule_flags_json = JSON.stringify(r.flags || []);
      row.held_reason = r.cleared ? 'send_me_first' : 'quality';
    }
  }
  // A draft waiting with no hold is read by the same rules before it is shown (an offer, price or claim the business has
  // not allowed is held with its sentence named, never shown as fine): lib/contentAgent/heldRecheck.js recheckPending.
  if (briefForHeld) {
    for (const row of rows.filter((x) => x.review_status === 'pending').slice(0, 20)) {
      const r = await (deps.recheckPending || recheckPending)(pool, { tenantId, row, brief: briefForHeld });
      if (r?.changed) {
        row.review_status = 'escalated';
        row.held_reason = null;
        row.decision_rule_flags_json = JSON.stringify(r.flags || []);
      }
    }
  }
  return rows.map((row) => normaliseContentRow(row, { timeZone, businessName, roleChannels, brief: briefForHeld }));
}

/** A 'posting' claim older than this never came back (lib/gbpReplyRunner.js POSTING_STALE_MINUTES). */
const POSTING_STALE_SQL = "status = 'posting' AND decided_at < DATEADD(MINUTE, -2, SYSDATETIMEOFFSET())";

const REPLY_COLS = `draft_id, run_id, site_id, gbp_review_id, reviewer_name, star_rating, review_text,
  reply_text, reply_final, status, held_reason, held_words, brief_cited_json, decided_by,
  decided_at, skip_reason, post_error_plain, created_at,
  CASE WHEN ${POSTING_STALE_SQL} THEN 1 ELSE 0 END AS posting_stale`;

export async function fetchReviewReplies(pool, tenantId, { limit = 50, waiting = false } = {}) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('limit', sql.Int, limit)
    .query(`SELECT TOP (@limit) ${REPLY_COLS}
              FROM arion.gbp_reply_draft
             WHERE tenant_id = @tenantId${waiting ? ` AND (status IN ('held','failed') OR (${POSTING_STALE_SQL}))` : ''}
             ORDER BY created_at DESC`);
  return r.recordset.map(normaliseReviewReplyRow);
}

/**
 * Every ARION agent's activity for one Business.
 *
 * `escalated` is returned as its OWN collection as well as inside `rows`, so a
 * page can put held drafts visibly apart without re-deriving which ones they are
 * — the same both-ways shape the queue endpoint uses for the same reason.
 */
export async function loadArionActivity(pool, tenantId, { limit = 50, waiting = false } = {}) {
  const degraded = [];
  const rows = [];
  const sources = [
    { agent: 'content', table: 'arion.content_agent_output', run: () => fetchContent(pool, tenantId, { limit, waiting }) },
    { agent: REVIEW_REPLY_AGENT.key, table: 'arion.gbp_reply_draft', run: () => fetchReviewReplies(pool, tenantId, { limit, waiting }) },
  ];
  for (const src of sources) {
    try {
      if (!(await tableExists(pool, src.table))) {
        console.warn(`[agents:activity] ${src.table} is not in this database yet`);
        degraded.push({ agent: src.agent, error: DEGRADED_WORDS.missing });
      } else {
        rows.push(...(await src.run()));
      }
    } catch (err) {
      console.error(`[agents:activity] ${src.table}:`, err);
      degraded.push({ agent: src.agent, error: DEGRADED_WORDS.unreadable });
    }
  }

  // ?waiting=1 — Needs you: only rows with a button on them.
  const sorted = sortActivity(waiting ? rows.filter(isWaiting) : rows);
  return {
    rows: sorted.filter((r) => r.status_label !== CONTENT_STATUS.escalated.label),
    escalated: sorted.filter((r) => r.status_label === CONTENT_STATUS.escalated.label),
    meta: {
      engine: ENGINE,
      total: sorted.length,
      waiting: sorted.filter((r) => r.status === 'proposed' && r.kind === 'proposal').length,
      approved_awaiting_publish: sorted.filter((r) => r.can_publish).length,
      degraded,
    },
  };
}

export default {
  ENGINE, ARION_AGENTS, COST_NOTE, CONTENT_STATUS, REVIEW_REPLY_AGENT,
  normaliseContentRow, normaliseReviewReplyRow, contentHeldWords, contentDecide, replyDecide, isWaiting,
  sortActivity, fetchContent, fetchReviewReplies, loadArionActivity, tableExists,
};

/** The extra files an infographic draft's one render job made: [{ name, label, url }] (empty when none). PURE given env. */
export function extrasOf(row, env = process.env) {
  const ex = parseReel(row?.reel_json)?.extras || {};
  const labels = { reel: row?.content_type === 'social_carousel' ? 'Slideshow video' : 'Reel video', story: 'Story video', pdf: 'PDF for LinkedIn' };
  return ['reel', 'story', 'pdf'].filter((n) => ex[n]).map((n) => ({ name: n, label: labels[n], url: extraPath(row.output_id, n, true, env) })).filter((e) => e.url);
}
